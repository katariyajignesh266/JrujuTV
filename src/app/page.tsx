'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { PageShell } from '@/components/layout/PageShell';
import { FeedPullToRefresh } from '@/components/video/FeedPullToRefresh';
import { VideoCard, VideoCardSkeleton } from '@/components/cards/VideoCard';
import { VirtualizedVideoGrid } from '@/components/video/VirtualizedVideoGrid';
import { EmptyState } from '@/components/shared/EmptyState';
import { Tv2, Plus, Loader2, RefreshCw, Sparkles, AlertCircle } from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { Video } from '@/types/content';
import { cn } from '@/lib/cn';

export default function HomePage() {
  const { role, user } = useAuthStore();
  return <HomeFeed key={role + '/' + (user?.id ?? '')} />;
}

function HomeFeed() {
  const { role, initialized } = useAuthStore();
  const [categories, setCategories] = useState<string[]>([]);
  const request = useRef<AbortController | null>(null);
  const isDesktop = useMediaQuery('(min-width: 768px)');
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [allChannelsSynced, setAllChannelsSynced] = useState(true);
  const [activeCategory, setActiveCategory] = useState('All');
  const [fetchError, setFetchError] = useState<{ message: string; append: boolean } | null>(null);

  const nextCursorRef = useRef<string | null>(null);
  const pageRef = useRef(1);
  const importVersion = useRef(0);
  const hasVideos = videos.length > 0;

  const selectCategory = useCallback((category: string) => {
    request.current?.abort();
    setLoading(true);
    setVideos([]);
    setFetchError(null);
    setActiveCategory(category);
  }, []);

  const fetchFeed = useCallback(
    async (
      pageNum: number = 1,
      append: boolean = false,
      cursor: string | null = null
    ) => {
      if (append && request.current) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      const versionAtStart = importVersion.current;
      try {
        setLoading(!append);
        setLoadingMore(append);
        setFetchError(null);

        // A new document gets a new shuffle. Pagination and client-side navigation reuse its seed.
        const seed = Math.floor(window.performance.timeOrigin);
        let url = `/api/feed/home?page=${pageNum}&pageSize=20&seed=${seed}`;
        if (activeCategory !== 'All') url += '&category=' + encodeURIComponent(activeCategory);
        if (cursor) {
          url += `&cursor=${encodeURIComponent(cursor)}`;
        }

        const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
        if (!res.ok) {
          throw new Error(`Feed request failed (${res.status})`);
        }
        const data = await res.json();

        if (controller.signal.aborted) return;
        if (!append && Array.isArray(data.categories)) {
          setCategories(data.categories);
          if (activeCategory !== 'All' && !data.categories.includes(activeCategory)) {
            selectCategory('All');
            return;
          }
        }
        if (data.videos) {
          if (append) {
            setVideos((prev) => {
              const existingIds = new Set(prev.map((v) => v.id));
              const newItems = data.videos.filter((v: Video) => !existingIds.has(v.id));
              return [...prev, ...newItems];
            });
          } else {
            setVideos(data.videos);
          }

          setHasMore(Boolean(data.hasMore) || importVersion.current !== versionAtStart);
          setAllChannelsSynced(data.allChannelsSynced !== false);
          nextCursorRef.current = data.nextCursor || null;
          pageRef.current = pageNum;
        }
      } catch (err: any) {
        if (controller.signal.aborted) return;
        console.error('Failed to load home feed:', err);
        setFetchError({ message: err?.message || 'Could not load videos. Please try again.', append });
      } finally {
        if (request.current === controller && !controller.signal.aborted) {
          request.current = null;
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [activeCategory, selectCategory]
  );

  useEffect(() => {
    if (!initialized) return;
    function refresh() {
      void fetchFeed();
    }
    refresh();
    window.addEventListener('channel-library-changed', refresh);
    return () => {
      request.current?.abort();
      window.removeEventListener('channel-library-changed', refresh);
    };
  }, [initialized, fetchFeed]);

  useEffect(() => {
    if (!initialized) return;
    function onImport() {
      if (hasVideos) {
        // Continue from the current cursor, even if the previous page was the last one.
        importVersion.current++;
        setHasMore(true);
      } else {
        void fetchFeed();
      }
    }
    window.addEventListener('channel-feed-updated', onImport);
    return () => window.removeEventListener('channel-feed-updated', onImport);
  }, [initialized, hasVideos, fetchFeed]);

  const handleLoadMore = useCallback(() => {
    if (loading || loadingMore || !hasMore) return;
    const nextPage = pageRef.current + 1;
    return fetchFeed(nextPage, true, nextCursorRef.current);
  }, [loading, loadingMore, hasMore, fetchFeed]);

  // Mobile (<768px): give the first video a hero slot so viewers have a clear starting point,
  // followed by a 1-column grid up to 767px (switching directly to 3+ columns at >=768px).
  const showMobileHero = !isDesktop && videos.length > 0;
  const heroVideo = showMobileHero ? videos[0] : null;
  const gridVideos = showMobileHero ? videos.slice(1) : videos;

  return (
    <PageShell>
      <FeedPullToRefresh>
        <CategoryChips categories={['All', ...categories]} activeCategory={activeCategory} onSelect={(category) => {
          if (category !== activeCategory) selectCategory(category);
        }} />

        {/* Video Feed */}
        <section aria-label="Videos feed" className="space-y-5">
          {loading && !hasVideos ? (
            <div className="space-y-5">
              {/* Mobile Hero Skeleton */}
              <div className="md:hidden">
                <VideoCardSkeleton count={1} layout="hero" />
              </div>
              {/* Responsive Grid Skeleton */}
              <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 md:gap-4 lg:gap-5 gap-y-5">
                <VideoCardSkeleton count={10} />
              </div>
            </div>
          ) : fetchError && videos.length === 0 ? (
            <div className="flex items-center justify-center min-h-[50dvh]">
              <div className="max-w-md w-full text-center space-y-4 p-6 rounded-3xl bg-[var(--color-bg-elevated)] border border-[var(--color-border)]">
                <div className="mx-auto h-12 w-12 rounded-2xl bg-red-500/10 flex items-center justify-center text-red-500">
                  <AlertCircle size={24} />
                </div>
                <div className="space-y-1">
                  <h2 className="font-display font-bold text-lg text-[var(--color-text-primary)]">
                    Could not load your feed
                  </h2>
                  <p className="text-sm text-[var(--color-text-secondary)]">{fetchError.message}</p>
                </div>
                <button
                  type="button"
                  onClick={() => fetchFeed()}
                  className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold bg-[#b43d2d] text-white hover:bg-[#9b3024] active:scale-95 transition-all"
                >
                  <RefreshCw size={15} />
                  <span>Try Again</span>
                </button>
              </div>
            </div>
          ) : videos.length === 0 && activeCategory === 'All' ? (
            <div className="flex items-center justify-center min-h-[50dvh]">
              <div className="max-w-md w-full text-center space-y-4">
                <EmptyState
                  icon={Tv2}
                  title={role === 'parent' ? 'No Videos in Your Feed' : 'Your Feed is Empty'}
                  description={
                    role === 'parent'
                      ? 'Add YouTube channels in Admin Controls to curate safe, educational, and fun content for your kids.'
                      : 'Ask your parents to add YouTube channels in their Parent account to watch safe videos here!'
                  }
                />
                {role === 'parent' && (
                  <div className="pt-2">
                    <Link
                      href="/settings/manage-channels"
                      className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold bg-[#b43d2d] text-white shadow-sm hover:bg-[#9b3024] active:scale-95 transition-all"
                    >
                      <Plus size={16} />
                      <span>Manage &amp; Add Channels</span>
                    </Link>
                  </div>
                )}
              </div>
            </div>
          ) : videos.length === 0 ? (
            /* A previously populated category can become empty during a refresh. */
            <div className="flex items-center justify-center min-h-[42dvh]">
              <div className="max-w-md w-full text-center space-y-4 p-6 rounded-3xl bg-[var(--color-bg-elevated)] border border-[var(--color-border)]">
                <div className="mx-auto h-12 w-12 rounded-2xl bg-amber-500/10 flex items-center justify-center text-amber-600 dark:text-amber-400">
                  <Sparkles size={22} />
                </div>
                <div className="space-y-1">
                  <h2 className="font-display font-bold text-lg text-[var(--color-text-primary)]">
                    No {activeCategory} videos right now
                  </h2>
                  <p className="text-sm text-[var(--color-text-secondary)]">
                    New videos will appear as channels in this category finish importing.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => selectCategory('All')}
                    className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold bg-[#b43d2d] text-white hover:bg-[#9b3024] active:scale-95 transition-all"
                  >
                    <span>Show All Videos</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Mobile Hero Slot */}
              {heroVideo && (
                <div className="md:hidden space-y-2">
                  <div className="flex items-center justify-between px-0.5">
                    <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#9c3529] dark:text-[#ffad95]">
                      {activeCategory === 'All' ? 'Featured Pick' : `${activeCategory} Pick`}
                    </span>
                    <span className="text-[11px] font-medium text-[var(--color-text-secondary)]">
                      {videos.length} videos
                    </span>
                  </div>
                  <VideoCard video={heroVideo} layout="hero" />
                </div>
              )}

              {/* Remaining Videos in 1-col Mobile / 3-6 col Desktop Virtualized Grid */}
              {gridVideos.length > 0 && (
                <VirtualizedVideoGrid
                  videos={gridVideos}
                  onLoadMore={handleLoadMore}
                  hasMore={hasMore && !fetchError}
                  isLoading={loading || loadingMore}
                />
              )}
            </>
          )}

          {/* Continuous look-ahead pre-load indicator */}
          {loadingMore && (
            <div className="pt-6 pb-4 flex justify-center">
              <div className="flex items-center gap-2.5 px-5 py-2.5 rounded-full bg-[var(--color-bg-secondary)] border border-[var(--color-border)] shadow-sm">
                <Loader2 size={15} className="animate-spin text-red-500" />
                <span className="text-[12px] font-medium text-[var(--color-text-secondary)]">Loading more videos…</span>
              </div>
            </div>
          )}

          {/* Keep existing cards visible when a refresh or the next page fails. */}
          {fetchError && videos.length > 0 && !loading && !loadingMore && (
            <div className="pt-6 pb-4 flex flex-col items-center gap-3">
              <p className="text-fluid-sm text-red-500 dark:text-red-400 font-medium">
                {fetchError.message}
              </p>
              <button
                type="button"
                onClick={fetchError.append ? handleLoadMore : () => fetchFeed()}
                className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl text-fluid-sm font-semibold bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20 hover:bg-red-500/20 active:scale-95 transition-all"
              >
                <RefreshCw size={14} />
                <span>Retry</span>
              </button>
            </div>
          )}

          {/* Manual load-more fallback */}
          {hasMore && !loadingMore && !loading && !fetchError && videos.length > 0 && (
            <div className="pt-4 pb-2 flex justify-center">
              <button
                type="button"
                onClick={handleLoadMore}
                className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl text-fluid-sm font-semibold bg-[var(--color-bg-secondary)] border border-[var(--color-border)] text-[var(--color-text-secondary)] hover:border-red-500/50 hover:text-red-600 dark:hover:text-red-400 active:scale-95 transition-all"
              >
                <span>Load More Videos</span>
              </button>
            </div>
          )}

          {/* End states */}
          {!hasMore && !loading && videos.length > 0 && !allChannelsSynced && (
            <div className="pt-6 pb-4 flex flex-col items-center gap-2">
              <div className="flex items-center gap-2 text-amber-500">
                <Loader2 size={14} className="animate-spin" />
                <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                  Still importing videos — more will appear as channels finish syncing
                </p>
              </div>
            </div>
          )}

          {!hasMore && !loading && videos.length > 0 && allChannelsSynced && (
            <div className="pt-6 pb-4 flex justify-center">
              <p className="text-[11px] font-medium text-[var(--color-text-disabled)] tracking-wide uppercase">
                — You&apos;ve reached the end of your feed —
              </p>
            </div>
          )}
        </section>
      </FeedPullToRefresh>
    </PageShell>
  );
}

const CATEGORY_EMOJIS: Record<string, string> = {
  All: '✨',
  Bhajans: '🎵',
  Stories: '📖',
  Education: '🎓',
  Cartoons: '🎨',
  Nature: '🌿',
  Festivals: '🎉',
  Yoga: '🧘',
};

function CategoryChips({
  categories,
  activeCategory,
  onSelect,
}: {
  categories: string[];
  activeCategory: string;
  onSelect: (cat: string) => void;
}) {

  return (
    <nav aria-label="Content categories" className="relative flex-1 min-w-0">
      <ul
        role="list"
        className="flex items-center gap-2 overflow-x-auto md:flex-wrap pb-1.5 scrollbar-hide -mx-1 px-1"
        style={{ scrollbarWidth: 'none' }}
      >
        {categories.map((cat) => {
          const isSelected = activeCategory === cat;
          return (
            <li key={cat} className="shrink-0">
              <button
                type="button"
                onClick={() => onSelect(cat)}
                className={cn(
                  'relative min-h-[38px] px-3.5 py-1.5 rounded-full text-[12.5px] font-semibold transition-all duration-200 whitespace-nowrap flex items-center gap-1.5',
                  'focus-visible:ring-2 focus-visible:ring-red-500/60 active:scale-95',
                  isSelected
                    ? [
                        'bg-[#74382f] text-[#fff7ef] dark:bg-[#f1c1a6] dark:text-[#342129]',
                        'shadow-sm border border-transparent',
                      ]
                    : [
                        'bg-[var(--color-bg-elevated)]',
                        'border border-[var(--color-border)]',
                        'text-[var(--color-text-secondary)]',
                        'hover:text-[var(--color-text-primary)] hover:border-neutral-400/70 dark:hover:border-white/20',
                      ]
                )}
                aria-pressed={isSelected}
              >
                <span className="text-[12px] leading-none" aria-hidden="true">{Object.hasOwn(CATEGORY_EMOJIS, cat) ? CATEGORY_EMOJIS[cat] : '▦'}</span>
                <span>{cat}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
