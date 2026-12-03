import 'server-only';
import { unstable_cache } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ShortVideo } from '../types';

// The older catalog RPC applies family, channel limit and watch-history rules,
// but its is_short field is based on duration. Confirm the public Shorts URL
// and the dimensions of the embeddable player before returning a candidate.
const isPublicShort = unstable_cache(async (id: string) => {
  const url = 'https://www.youtube.com/shorts/' + id;
  const resolve = await fetch(url, {
    method: 'HEAD', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(8000),
  });
  if ([301, 302, 303, 307, 308].includes(resolve.status)) {
    const location = new URL(resolve.headers.get('location') ?? url, url);
    if (location.pathname === '/watch' && location.searchParams.get('v') === id) return false;
    throw new Error('YouTube could not verify this Shorts URL');
  }
  if ([404, 410].includes(resolve.status)) return false;
  if (!resolve.ok) throw new Error('YouTube Shorts lookup unavailable');

  const metadata = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url), {
    cache: 'no-store', signal: AbortSignal.timeout(8000),
  });
  if ([401, 403, 404, 410].includes(metadata.status)) return false;
  if (!metadata.ok) throw new Error('YouTube player metadata unavailable');
  const { width, height, type } = await metadata.json();
  return type === 'video' && Number(width) > 0 && Number(height) >= Number(width);
}, ['public-youtube-shorts-v1'], { revalidate: 86400 });

export async function publicCatalogPage(
  db: SupabaseClient, seed: number, cursor: unknown, nativeFile: (id: string) => Promise<string | null>,
) {
  const offset = cursor == null ? 0 : Number(String(cursor).match(/^catalog:(\d+)$/)?.[1]);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2147483632) {
    return Response.json({ error: 'Invalid catalog cursor' }, { status: 400 });
  }
  const { data, error } = await db.rpc('get_shorts_feed', { p_seed: seed, p_cursor: offset, p_limit: 15 });
  if (error || !Array.isArray(data?.videos)) throw new Error('Shorts catalog unavailable');
  const candidates: ShortVideo[] = data.videos.filter((v: ShortVideo) =>
    /^[\w-]{11}$/.test(v.youtube_video_id) && v.duration_seconds > 0 && v.duration_seconds <= 180);
  const checks = await Promise.allSettled(candidates.map(async video => {
    if (!await isPublicShort(video.youtube_video_id)) return null;
    const file = video.media_status === 'ready' && video.storage_url || await nativeFile(video.youtube_video_id);
    return { ...video, is_short: true, storage_url: file, media_status: file ? 'ready' : 'pending' };
  }));
  const videos = checks.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []);
  if (!videos.length && checks.some(result => result.status === 'rejected')) throw new Error('Could not verify Shorts');
  const next = data.next_cursor;
  return Response.json({ videos, next_cursor: data.has_more && Number.isInteger(next) && next > offset ? 'catalog:' + next : null },
    { headers: { 'Cache-Control': 'private, no-store' } });
}
