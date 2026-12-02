'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Channel, Video } from '@/types/content';

const pageSize = 20;
type Cursor = { published_at: string | null; id: string };

export function useChannelVideos(channelId: string) {
  const [channel, setChannel] = useState<Channel | null>(null);
  const [videos, setVideos] = useState<Video[]>([]);
  const [requested, setRequested] = useState(pageSize);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const loaded = useRef(0);
  const cursor = useRef<Cursor | null>(null);
  const active = useRef<AbortController | null>(null);

  const read = useCallback(async (target: number, refresh = false) => {
    if (refresh) active.current?.abort();
    else if (active.current || loaded.current >= target) return;
    const request = new AbortController();
    active.current = request;
    const after = refresh ? null : cursor.current;
    const size = refresh ? pageSize : Math.min(pageSize, target - loaded.current);
    const query = new URLSearchParams({ pageSize: String(size) });
    if (after) {
      if (after.published_at) query.set('cursor_published_at', after.published_at);
      query.set('cursor_id', after.id);
    }
    setLoadingMore(!!after);
    setFetchError(null);
    try {
      const response = await fetch(`/api/channels/${channelId}/videos?${query}`, { signal: request.signal, cache: 'no-store' });
      const data = await response.json();
      if (!response.ok || !data.channel || !Array.isArray(data.videos)) throw new Error('Could not load channel videos. Try again.');
      if (active.current !== request) return;
      const items: Video[] = data.videos;
      setChannel(data.channel);
      setVideos(previous => refresh ? items : [...previous, ...items]);
      loaded.current = (refresh ? 0 : loaded.current) + items.length;
      // An empty read while the next YouTube page is importing must keep the last displayed cursor.
      cursor.current = data.nextCursor ?? after;
      setHasMore(data.hasMore);
    } catch {
      if (!request.signal.aborted) setFetchError('Could not load channel videos. Try again.');
    } finally {
      if (active.current === request) {
        active.current = null;
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [channelId]);

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  useEffect(() => { void read(requested); }, [read, requested]);

  const importing = channel?.sync_status === 'pending' || channel?.sync_status === 'in_progress';
  useEffect(() => {
    const waiting = importing && videos.length < requested && !fetchError;
    const timer = waiting ? window.setInterval(() => void read(requested), 4000) : undefined;
    function onBatch(event: Event) {
      const detail = (event as CustomEvent<{ channelId: string; incremental: boolean }>).detail;
      if (detail.channelId !== channelId) return;
      if (detail.incremental) {
        setRequested(pageSize);
        void read(pageSize, true);
      } else if (waiting) void read(requested);
    }
    window.addEventListener('channel-import-batch', onBatch);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('channel-import-batch', onBatch);
    };
  }, [channelId, importing, videos.length, requested, fetchError, read]);

  const loadMore = useCallback(() => setRequested(target => Math.max(target, loaded.current + pageSize)), []);
  return {
    channel, videos, loading, loadingMore, fetchError, hasMore,
    canLoadMore: (hasMore || importing) && videos.length >= requested && !fetchError,
    loadMore, retry: () => void read(requested),
  };
}
