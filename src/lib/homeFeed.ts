import 'server-only';

import { isAuthSessionMissingError } from '@supabase/supabase-js';
import { formatDuration } from '@/lib/formatters';
import { createClient } from '@/lib/supabase/server';
import type { HomeFeedPage, InitialHomeFeed, Video } from '@/types/content';

type FeedClient = Awaited<ReturnType<typeof createClient>>;
type ChannelCursor = { published_at: string | null; id: string };
type CursorMap = Record<string, ChannelCursor>;
type FeedChannel = { id: string; title: string; thumbnail_url: string; sync_status?: string | null };

interface HomeFeedRequest {
  page: number;
  pageSize: number;
  seed: number;
  category?: string | null;
  cursor?: string | null;
}

function decodeCursor(raw?: string | null): CursorMap {
  if (!raw) return {};
  // Older clients may send the JSON map directly.
  try {
    const json = raw.trimStart().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const map = JSON.parse(json);
    return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  } catch {
    return {};
  }
}

function encodeCursor(cursors: CursorMap) {
  return Buffer.from(JSON.stringify(cursors)).toString('base64');
}

// Mulberry32 + Fisher-Yates. Every page of a shuffle uses the same channel order.
function shuffleChannels(channels: FeedChannel[], seed: number) {
  let state = seed | 0;
  const shuffled = channels.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const rand = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    const j = Math.floor(rand * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

async function getViewer(supabase: FeedClient) {
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error && !isAuthSessionMissingError(error)) throw error;

  let completedVideoIds: string[] = [];
  const role = user?.app_metadata?.role ?? user?.user_metadata?.role;
  if (user && role === 'child') {
    const result = await supabase.rpc('get_child_completed_video_ids', { p_child_id: user.id });
    if (!result.error && result.data) completedVideoIds = result.data;
  }

  // Match authStore's identity even for legacy sessions without role metadata.
  const viewerKey = user ? (user.app_metadata?.role === 'child' ? 'child/' : 'parent/') + user.id : 'guest/';
  return { viewerKey, completedVideoIds };
}

async function getChannels(supabase: FeedClient, category?: string | null): Promise<FeedChannel[]> {
  let query = supabase.from('channels').select('id, title, thumbnail_url, sync_status').eq('is_active', true);
  if (category && category !== 'All') query = query.eq('category_name', category);
  const { data, error } = await query;
  if (!error) return data ?? [];
  if (!error.message.includes('sync_status')) throw error;

  // Older installations can still serve a feed while sync tracking is rolled out.
  let fallback = supabase.from('channels').select('id, title, thumbnail_url').eq('is_active', true);
  if (category && category !== 'All') fallback = fallback.eq('category_name', category);
  const result = await fallback;
  if (result.error) throw result.error;
  return result.data ?? [];
}

async function getCategories(supabase: FeedClient, completedVideoIds: string[]): Promise<string[]> {
  const result = await supabase.rpc('get_home_feed_categories', { p_exclude_video_ids: completedVideoIds });
  if (result.error && result.error.code !== 'PGRST202') throw result.error;
  return (result.data ?? []).map((row: { name: string }) => row.name);
}

// Older databases may not have the interleaving RPC yet. Bound the candidate
// window for each channel and advance cursors only for videos actually returned.
async function getFallbackVideos(
  supabase: FeedClient, channels: FeedChannel[], cursors: CursorMap, pageSize: number, completedVideoIds: string[],
) {
  const perChannelLimit = Math.max(4, Math.ceil(pageSize / channels.length) + 2);
  const candidates = await Promise.all(channels.map(async (channel) => {
    let query = supabase.from('videos').select('*')
      .eq('channel_id', channel.id)
      .gte('duration_seconds', 300)
      .eq('is_short', false)
      .order('published_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(perChannelLimit + 1);

    if (completedVideoIds.length) query = query.not('id', 'in', '(' + completedVideoIds.join(',') + ')');
    const cur = cursors[channel.id];
    if (cur?.published_at && cur.id) {
      query = query.or(`published_at.lt.${cur.published_at},and(published_at.eq.${cur.published_at},id.lt.${cur.id})`);
    }
    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as Video[];
  }));

  const videos: Video[] = [];
  const nextCursors = { ...cursors };
  for (let row = 0; row < perChannelLimit && videos.length < pageSize; row++) {
    const before = videos.length;
    for (let i = 0; i < channels.length && videos.length < pageSize; i++) {
      const video = candidates[i][row];
      if (!video) continue;
      const { id, title, thumbnail_url } = channels[i];
      videos.push({
        ...video,
        channel: { id, title, thumbnail_url },
        channelName: title,
        channelAvatarUrl: thumbnail_url,
        duration: formatDuration(video.duration_seconds),
      });
      nextCursors[id] = { published_at: video.published_at, id: video.id };
    }
    if (videos.length === before) break;
  }
  const candidateCount = candidates.reduce((count, pool) => count + pool.length, 0);
  return { videos, hasMore: candidateCount > videos.length, nextCursor: encodeCursor(nextCursors) };
}

async function getVideos(
  supabase: FeedClient, channels: FeedChannel[], request: HomeFeedRequest, completedVideoIds: string[],
): Promise<Pick<HomeFeedPage, 'videos' | 'hasMore' | 'nextCursor' | 'total'>> {
  if (!channels.length) return { videos: [], hasMore: false, nextCursor: null, total: 0 };

  const ordered = shuffleChannels(channels, request.seed);
  const cursors = decodeCursor(request.cursor);
  const { data, error } = await supabase.rpc('get_interleaved_feed_cursor', {
    p_channel_ids: ordered.map((channel) => channel.id),
    p_channel_cursors: cursors,
    p_limit: request.pageSize,
    p_min_duration: 300,
    p_exclude_video_ids: completedVideoIds,
  });
  const rpcVideos = Array.isArray(data?.videos) ? data.videos : data;
  if (!error && Array.isArray(rpcVideos)) {
    return {
      videos: rpcVideos.map((video: Video) => ({ ...video, duration: formatDuration(video.duration_seconds) })),
      hasMore: Boolean(data?.has_more),
      nextCursor: data?.next_cursors ? encodeCursor(data.next_cursors) : null,
    };
  }
  return getFallbackVideos(supabase, ordered, cursors, request.pageSize, completedVideoIds);
}

/** Request-scoped. Both the initial HTML and pagination use the viewer's RLS session. */
export async function getHomeFeed(request: HomeFeedRequest): Promise<InitialHomeFeed> {
  const supabase = await createClient();
  const [{ viewerKey, completedVideoIds }, activeChannels] = await Promise.all([
    getViewer(supabase),
    getChannels(supabase, request.category),
  ]);
  const [categories, page] = await Promise.all([
    request.page === 1 ? getCategories(supabase, completedVideoIds) : undefined,
    getVideos(supabase, activeChannels, request, completedVideoIds),
  ]);
  return {
    viewerKey,
    feed: {
      ...page,
      categories,
      allChannelsSynced: activeChannels.every((c) => !c.sync_status || c.sync_status === 'complete'),
      seed: request.seed,
      page: request.page,
    },
  };
}
