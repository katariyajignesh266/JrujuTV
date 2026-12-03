import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { createClient as createCatalogClient, type SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import type { ShortVideo } from '@/features/shorts/types';
import { publicCatalogPage } from '@/features/shorts/api/publicShortsCatalog';

interface Channel {
  id: string;
  title: string;
  thumbnail_url: string;
  youtube_channel_id: string;
  shorts_limit: number | null;
}

interface Position { token?: string; offset: number; served: number }
type Positions = Record<string, Position | null>;

// Only public playlist pages are shared between viewers. Channel permissions,
// watch history and catalog media URLs are read again on every request.
async function playlistPage(channelId: string, token?: string) {
  const params = new URLSearchParams({
    part: 'contentDetails', playlistId: 'UUSH' + channelId.slice(2), maxResults: '50',
    fields: 'items(contentDetails(videoId,videoPublishedAt)),nextPageToken',
  });
  if (token) params.set('pageToken', token);
  const response = await fetch('https://www.googleapis.com/youtube/v3/playlistItems?' + params, {
    headers: { 'X-Goog-Api-Key': process.env.YOUTUBE_API_KEY! },
    next: { revalidate: 3600 }, signal: AbortSignal.timeout(10000),
  });
  const data = await response.json();
  if (response.status === 404 && data.error?.errors?.[0]?.reason === 'playlistNotFound') {
    return { ids: [], next: undefined, oldest: undefined };
  }
  if (!response.ok || !Array.isArray(data.items)) throw new Error('Shorts playlist unavailable');
  const details = data.items.map((item: { contentDetails: { videoId: string; videoPublishedAt?: string } }) =>
    item.contentDetails) as { videoId: string; videoPublishedAt?: string }[];
  return {
    ids: details.map(item => item.videoId),
    oldest: details.at(-1)?.videoPublishedAt,
    next: data.nextPageToken as string | undefined,
  };
}

async function nativeFile(id: string) {
  if (!/^[\w-]{11}$/.test(id)) return null;
  // An original supplied by the publisher can also be shipped with the app.
  const file = await stat(path.join(process.cwd(), 'public', 'shorts', id + '.mp4')).catch(() => null);
  return file?.isFile() ? '/shorts/' + id + '.mp4' : null;
}

async function channelPage(db: SupabaseClient, userId: string | undefined, channel: Channel, pos: Position, take: number) {
  const { ids, next, oldest } = await playlistPage(channel.youtube_channel_id, pos.token);
  const remaining = ids.slice(pos.offset);
  const rows = remaining.length ? await db.from('videos').select('*')
    .eq('channel_id', channel.id).in('youtube_video_id', remaining).gt('duration_seconds', 0) : { data: [], error: null };
  if (rows.error) throw rows.error;
  const catalog = new Map(rows.data.map(row => [row.youtube_video_id, row]));
  const seen = userId && rows.data.length ? await db.from('short_views').select('video_id')
    .eq('user_id', userId).gte('max_progress_percent', 50).in('video_id', rows.data.map(row => row.id)) : { data: [], error: null };
  if (seen.error) throw seen.error;
  const watched = new Set(seen.data.map(row => row.video_id));
  const videos: ShortVideo[] = [];
  let offset = pos.offset;
  const limit = Math.min(take, (channel.shorts_limit ?? Infinity) - pos.served);
  while (offset < ids.length && videos.length < limit) {
    const id = ids[offset++];
    const row = catalog.get(id);
    if (!row || watched.has(row.id)) continue;
    const storage = (row.media_status === 'ready' && row.storage_url) || await nativeFile(id);
    if (!storage && (row.playback_status === 'unplayable' || row.is_embeddable === false)) continue;
    videos.push({
      id: row.id, channel_id: channel.id, youtube_video_id: id, is_short: true,
      title: row.title, thumbnail_url: row.thumbnail_url, duration_seconds: row.duration_seconds,
      published_at: row.published_at, view_count: row.view_count, storage_url: storage || null,
      media_status: storage ? 'ready' : 'pending', poster_url: row.poster_url,
      channel: { id: channel.id, title: channel.title, thumbnail_url: channel.thumbnail_url },
    });
  }
  const served = pos.served + videos.length;
  let position: Position | null = null;
  if (channel.shorts_limit == null || served < channel.shorts_limit) {
    if (offset < ids.length) position = { ...pos, offset, served };
    else if (next) {
      // A partially imported channel may have thousands of older playlist
      // entries. Stop once even its oldest catalog upload is newer than this page.
      const first = await db.from('videos').select('published_at').eq('channel_id', channel.id)
        .order('published_at', { ascending: true, nullsFirst: true }).limit(1).maybeSingle();
      if (first.error) throw first.error;
      if (first.data && (!oldest || !first.data.published_at || Date.parse(first.data.published_at) <= Date.parse(oldest))) {
        position = { token: next, offset: 0, served };
      }
    }
  }
  return { videos, position };
}

export async function POST(request: Request) {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const body = await request.json().catch(() => null);
  if (!Number.isSafeInteger(body?.seed)) return Response.json({ error: 'Invalid feed seed' }, { status: 400 });
  try {
    const session = await createClient();
    if (!secret || !process.env.YOUTUBE_API_KEY || String(body.cursor ?? '').startsWith('catalog:')) {
      return await publicCatalogPage(session, body.seed, body.cursor, nativeFile);
    }
    const { data: { user }, error } = await session.auth.getUser();
    if (error && error.name !== 'AuthSessionMissingError') return Response.json({ error: 'Session unavailable' }, { status: 401 });
    // Signed-in viewers use their own RLS policies. The existing guest feed
    // exposes active, Shorts-enabled channels with only public video metadata.
    const db = user ? session : createCatalogClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, secret, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const sign = (payload: string) => createHmac('sha256', secret)
      .update(JSON.stringify(['shorts', user?.id ?? 'guest', body.seed, payload])).digest('base64url');
    let positions: Positions = {};
    if (body.cursor != null) {
      const [payload, signature] = String(body.cursor).split('.');
      const expected = sign(payload);
      if (!signature || Buffer.byteLength(signature) !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
        return Response.json({ error: 'Invalid feed cursor' }, { status: 400 });
      }
      positions = JSON.parse(Buffer.from(payload, 'base64url').toString());
    }
    const result = await db.from('channels').select('id,title,thumbnail_url,youtube_channel_id,shorts_limit')
      .eq('is_active', true).eq('shorts_enabled', true);
    if (result.error) throw result.error;
    const rank = (id: string) => createHash('sha256').update(body.seed + id).digest('hex');
    const channels = result.data.filter(ch => ch.shorts_limit !== 0 && positions[ch.id] !== null)
      .sort((a, b) => rank(a.id).localeCompare(rank(b.id)));
    const take = Math.max(1, Math.ceil(15 / Math.max(1, channels.length)));
    const results = await Promise.allSettled(channels.map(channel =>
      channelPage(db, user?.id, channel, positions[channel.id] ?? { offset: 0, served: 0 }, take)));
    const videos: ShortVideo[] = [];
    const pages = results.flatMap((result, index) => {
      if (result.status === 'rejected') return [];
      positions[channels[index].id] = result.value.position;
      return [result.value];
    });
    if (channels.length && !pages.length && body.cursor == null) {
      return await publicCatalogPage(session, body.seed, null, nativeFile);
    }
    if (channels.length && !pages.length) throw new Error('Shorts lists unavailable');
    for (let i = 0; i < take; i++) {
      for (const page of pages) {
        if (page.videos[i]) videos.push(page.videos[i]);
      }
    }
    let cursor = null;
    if (pages.length < channels.length || pages.some(page => page.position)) {
      const payload = Buffer.from(JSON.stringify(positions)).toString('base64url');
      cursor = payload + '.' + sign(payload);
    }
    return Response.json({ videos, next_cursor: cursor }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return Response.json({ error: 'Could not load the channel Shorts lists' }, { status: 502 });
  }
}
