import 'server-only';
import type { ChannelPreview } from '@/types/content';

interface YouTubeChannel {
  id: string;
  snippet: {
    title: string;
    customUrl?: string;
    description?: string;
    thumbnails?: Record<string, { url: string }>;
  };
  statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean; videoCount?: string };
  contentDetails?: { relatedPlaylists?: { uploads?: string } };
}

async function youtubeItems<T>(resource: string, params: Record<string, string>): Promise<T[]> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) throw new Error('YouTube search is not configured on this server.');
  const response = await fetch('https://www.googleapis.com/youtube/v3/' + resource + '?' + new URLSearchParams(params), {
    headers: { 'X-Goog-Api-Key': key },
    next: { revalidate: 600 },
  });
  const data = await response.json();
  if (!response.ok) {
    const reason = data.error?.errors?.[0]?.reason;
    if (['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded'].includes(reason)) {
      throw new Error('YouTube’s search limit has been reached. Try again later.');
    }
    throw new Error('YouTube could not return channel details. Please try again.');
  }
  return data.items ?? [];
}

function searchKey(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}

export async function searchYouTubeChannels(query: string): Promise<ChannelPreview[]> {
  const matches = await youtubeItems<{ id: { channelId: string } }>('search', {
    q: query, type: 'channel', part: 'snippet', order: 'relevance', maxResults: '6', fields: 'items(id/channelId)',
  });
  const ids = [...new Set(matches.map((item) => item.id.channelId).filter(Boolean))];
  if (!ids.length) return [];

  const items = await youtubeItems<YouTubeChannel>('channels', {
    id: ids.join(','), part: 'snippet,statistics,contentDetails',
  });
  const byId = new Map(items.map((item) => [item.id, item]));
  const channels: ChannelPreview[] = [];
  for (const id of ids) {
    const item = byId.get(id);
    const uploads = item?.contentDetails?.relatedPlaylists?.uploads;
    if (!item || !uploads) continue;
    const { snippet, statistics } = item;
    const thumbnails = snippet.thumbnails;
    channels.push({
      youtube_channel_id: id, title: snippet.title, handle: snippet.customUrl,
      thumbnail_url: thumbnails?.high?.url ?? thumbnails?.medium?.url ?? thumbnails?.default?.url ?? '',
      description: snippet.description, uploads_playlist_id: uploads,
      subscriber_count: Number(statistics?.subscriberCount ?? 0),
      subscribers_hidden: statistics?.hiddenSubscriberCount,
      video_count: Number(statistics?.videoCount ?? 0),
    });
  }
  // A handle identifies a single channel. Display names can be shared by many channels.
  const key = searchKey(query);
  const top = channels[0];
  if (!top) return [];
  const handle = channels.find((item) => item.handle?.toLowerCase() === query.toLowerCase());
  const names = channels.filter((item) => key && searchKey(item.title) === key);
  const strongestName = names.sort((a, b) => b.subscriber_count - a.subscriber_count)[0];
  const best = handle ?? (strongestName && strongestName.subscriber_count >= top.subscriber_count ? strongestName : top);
  return [best, ...channels.filter((item) => item !== best)].slice(0, 3);
}
