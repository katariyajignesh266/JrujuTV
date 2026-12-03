'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ShortVideo } from '../types';
import { fetchShortsFeed, resetShortsHistory } from '../api/shortsApi';
import { useShortsFeatureStore } from '../store/shortsStore';

export function useShortsFeedQuery(initialized: boolean) {
  const [videos, setVideos] = useState<ShortVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const activeIndex = useShortsFeatureStore(state => state.activeIndex);
  const request = useRef<AbortController | null>(null);
  const seed = useRef(0);
  const cursor = useRef<string | null>(null);
  const seen = useRef(new Set<string>());

  const readPage = useCallback(async (first: boolean, replay = false) => {
    if (first) {
      request.current?.abort();
      setLoading(true);
      setLoadFailed(false);
      setHasMore(false);
      setVideos([]);
      seen.current.clear();
      cursor.current = null;
      seed.current = Math.floor(Math.random() * 1000000);
      useShortsFeatureStore.getState().setActiveIndex(0);
    } else if (request.current || !cursor.current) return;
    setLoadingMore(!first);
    setMoreFailed(false);
    const controller = new AbortController();
    request.current = controller;
    try {
      if (replay) await resetShortsHistory();
      do {
        const page = await fetchShortsFeed(seed.current, cursor.current, controller.signal);
        if (controller.signal.aborted) return;
        const blacklist = useShortsFeatureStore.getState().unplayableVideoIds;
        const added = page.videos.filter(video => {
          const id = video.youtube_video_id;
          if (!video.is_short || !/^[\w-]{11}$/.test(id) || seen.current.has(id) || blacklist.has(id) || blacklist.has(video.id)) return false;
          seen.current.add(id);
          return true;
        });
        cursor.current = page.next_cursor;
        setHasMore(!!page.next_cursor);
        if (added.length) {
          setVideos(previous => [...previous, ...added]);
          break;
        }
      } while (cursor.current);
    } catch {
      if (!controller.signal.aborted) {
        if (first) setLoadFailed(true);
        else setMoreFailed(true);
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  useEffect(() => {
    if (initialized) void readPage(true);
    return () => { request.current?.abort(); };
  }, [initialized, readPage]);

  const loadMore = useCallback(() => { void readPage(false); }, [readPage]);
  useEffect(() => {
    if (hasMore && !moreFailed && activeIndex >= videos.length - 5) loadMore();
  }, [activeIndex, hasMore, moreFailed, videos.length, loadMore]);

  return {
    videos, loading, loadFailed, loadingMore, loadMore, moreFailed, hasMore,
    replayShorts: () => readPage(true, true), refetch: () => readPage(true),
  };
}
