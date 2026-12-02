import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Channel } from '@/types/content';

interface Upload {
  contentDetails: { videoId: string; videoPublishedAt?: string };
}

interface YouTubeVideo {
  id: string;
  snippet: {
    title: string;
    publishedAt: string;
    thumbnails?: Record<string, { url: string }>;
  };
  contentDetails: { duration: string };
  statistics?: { viewCount?: string };
  status: { privacyStatus: string; embeddable: boolean };
}

interface YouTubePage<T> {
  items: T[];
  nextPageToken?: string;
}

const playlistLimit = 20000;
const archivePrefix = 'archive:';
interface ArchivePosition { before: string; token?: string; page?: number }

function archiveCursor(position: ArchivePosition) {
  return archivePrefix + JSON.stringify(position);
}

async function archiveIds(channelId: string, cursor: string) {
  const position: ArchivePosition = JSON.parse(cursor.slice(archivePrefix.length));
  const page = await youtubePage<{ id: { videoId: string }; snippet: { publishedAt: string } }>('search', {
    channelId, type: 'video', part: 'snippet', order: 'date', maxResults: '50',
    publishedBefore: position.before, ...(position.token && { pageToken: position.token }),
    fields: 'items(id/videoId,snippet/publishedAt),nextPageToken',
  });
  const oldest = page.items.map(item => item.snippet.publishedAt).sort()[0];
  const pageNumber = (position.page ?? 0) + 1;
  let next: string | null = null;
  // Channel search exposes at most 500 results per query. Start an overlapping
  // date window before that ceiling. Upserts keep equal timestamps safe.
  if (page.nextPageToken && (pageNumber < 8 || !oldest || Date.parse(oldest) >= Date.parse(position.before))) {
    next = archiveCursor({ before: position.before, token: page.nextPageToken, page: pageNumber });
  } else if (oldest) {
    const before = Date.parse(oldest) < Date.parse(position.before) ? oldest
      : new Date(Date.parse(position.before) - 1).toISOString();
    next = archiveCursor({ before });
  }
  return { ids: page.items.map(item => item.id.videoId), next, oldest };
}

async function youtubePage<T>(resource: string, params: Record<string, string>): Promise<YouTubePage<T>> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) throw new Error('YouTube import is not configured.');
  const response = await fetch('https://www.googleapis.com/youtube/v3/' + resource + '?' + new URLSearchParams(params), {
    headers: { 'X-Goog-Api-Key': key },
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok || !Array.isArray(data.items)) throw new Error('YouTube could not load this batch of uploads.');
  return data;
}

function durationSeconds(duration: string) {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(duration);
  if (!match) return 0;
  return Number(match[1] || 0) * 86400 + Number(match[2] || 0) * 3600
    + Number(match[3] || 0) * 60 + Number(match[4] || 0);
}

async function playlistIds(channel: Channel, cursor: string | null) {
  const page = await youtubePage<Upload>('playlistItems', {
    playlistId: channel.uploads_playlist_id, part: 'contentDetails', maxResults: '50',
    ...(cursor && { pageToken: cursor }),
  });
  if (cursor && page.nextPageToken === cursor) throw new Error('YouTube returned the same page twice.');
  return {
    ids: page.items.map(item => item.contentDetails.videoId).filter(Boolean),
    next: page.nextPageToken ?? null,
    oldest: page.items.flatMap(item => item.contentDetails.videoPublishedAt ? [item.contentDetails.videoPublishedAt] : []).sort()[0],
  };
}

async function readUploads(channel: Channel, cursor: string | null) {
  const page = cursor?.startsWith(archivePrefix)
    ? await archiveIds(channel.youtube_channel_id, cursor)
    : await playlistIds(channel, cursor);
  const ids = [...new Set(page.ids)];
  const videos = ids.length ? (await youtubePage<YouTubeVideo>('videos', {
    id: ids.join(','), part: 'snippet,contentDetails,statistics,status',
  })).items : [];
  const now = new Date().toISOString();
  const rows = videos.map(video => {
    const thumbs = video.snippet.thumbnails;
    const seconds = durationSeconds(video.contentDetails.duration);
    const playable = video.status.privacyStatus === 'public' && video.status.embeddable && seconds > 0;
    return {
      channel_id: channel.id, youtube_video_id: video.id, title: video.snippet.title,
      thumbnail_url: thumbs?.maxres?.url ?? thumbs?.standard?.url ?? thumbs?.high?.url
        ?? thumbs?.medium?.url ?? thumbs?.default?.url ?? `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`,
      duration_seconds: seconds, view_count: Number(video.statistics?.viewCount ?? 0),
      published_at: video.snippet.publishedAt, is_embeddable: video.status.embeddable,
      playback_status: playable ? 'playable' : 'unplayable', last_checked_at: now, last_synced_at: now,
    };
  });
  return { rows, next: page.next, oldest: page.oldest, processed: ids.length };
}

// Commit each YouTube page before advancing its cursor. Replaying a page after a
// failed write is safe, including when another parent tab imports the same page.
export async function importChannelUploads(
  db: SupabaseClient, initial: Channel, mode: 'initial' | 'continue' | 'refresh',
) {
  let channel = initial;
  const incremental = mode === 'refresh' && channel.sync_status === 'complete' && !!channel.last_full_sync_at;
  if (channel.sync_status === 'complete' && channel.last_full_sync_at && !incremental) return channel;
  let eligible = 0;
  let includePlaybackFields = true;
  const maxPages = incremental || channel.sync_page_token?.startsWith(archivePrefix) ? 1 : mode === 'initial' ? 3 : 5;

  let reportedTotal = channel.total_video_count || channel.video_count;
  if (incremental || !reportedTotal) {
    const stats = await youtubePage<{ statistics: { videoCount: string } }>('channels', {
      id: channel.youtube_channel_id, part: 'statistics',
    });
    if (stats.items[0]) reportedTotal = Number(stats.items[0].statistics.videoCount);
  }

  for (let page = 0; page < maxPages; page++) {
    const cursor = incremental ? null : channel.sync_page_token ?? null;
    const { rows, next: nextPage, oldest, processed } = await readUploads(channel, cursor);
    let next = nextPage;
    if (rows.length) {
      const conflict = { onConflict: 'channel_id,youtube_video_id' };
      if (includePlaybackFields) {
        const { error } = await db.from('videos').upsert(rows, conflict);
        if (error) {
          if (error.code !== 'PGRST204' || !/is_embeddable|playback_status|last_checked_at/.test(error.message)) throw error;
          includePlaybackFields = false;
        }
      }
      if (!includePlaybackFields) {
        const baseRows = rows.map(({ is_embeddable, playback_status, last_checked_at, ...video }) => video);
        const { error } = await db.from('videos').upsert(baseRows, conflict);
        if (error) throw error;
      }
    }

    const shorts = await db.from('videos').select('id', { count: 'exact', head: true })
      .eq('channel_id', channel.id).eq('is_short', true).gt('duration_seconds', 0);
    if (shorts.error || shorts.count == null) throw new Error('Could not count imported Shorts.');
    let synced = (!cursor && channel.sync_status === 'complete' ? 0 : channel.synced_video_count ?? 0) + processed;
    if (cursor?.startsWith(archivePrefix)) {
      const stored = await db.from('videos').select('id', { count: 'exact', head: true }).eq('channel_id', channel.id);
      if (stored.error || stored.count == null) throw new Error('Could not count archived uploads.');
      synced = Math.max(channel.synced_video_count ?? 0, stored.count);
    } else if (!incremental && !next && oldest && synced >= playlistLimit && reportedTotal > synced) {
      next = archiveCursor({ before: oldest });
    }
    const now = new Date().toISOString();
    let update = db.from('channels').update({
      video_count: reportedTotal, total_video_count: reportedTotal, shorts_total_count: shorts.count,
      last_synced_at: now,
      ...(!incremental && {
        sync_status: next ? 'in_progress' : 'complete', sync_page_token: next,
        synced_video_count: synced,
        ...(!next && { last_full_sync_at: now }),
      }),
    }).eq('id', channel.id).eq('parent_id', channel.parent_id);
    if (!incremental) {
      update = update.eq('sync_status', channel.sync_status!).eq('synced_video_count', channel.synced_video_count ?? 0);
      update = cursor ? update.eq('sync_page_token', cursor) : update.is('sync_page_token', null);
    }
    const saved = await update.select('*').maybeSingle();
    if (saved.error) throw saved.error;
    if (!saved.data) {
      const current = await db.from('channels').select('*').eq('id', channel.id).single();
      if (current.error) throw current.error;
      return current.data as Channel;
    }
    channel = saved.data as Channel;
    eligible += rows.filter(video => video.duration_seconds >= 300).length;
    if (incremental || !next || next.startsWith(archivePrefix) || (mode === 'initial' && eligible >= 20)) break;
  }
  return channel;
}
