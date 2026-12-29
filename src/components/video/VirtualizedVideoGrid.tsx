// src/components/video/VirtualizedVideoGrid.tsx
'use client';

import { useRef, useState, useEffect, useMemo, useContext } from 'react';
import { useVirtualizer, useWindowVirtualizer } from '@tanstack/react-virtual';
import { Video } from '@/types/content';
import { VideoCard } from '@/components/cards/VideoCard';
import { MainScrollContext } from '@/components/layout/MainScrollContext';
import { cn } from '@/lib/cn';

interface VirtualizedVideoGridProps {
  videos: Video[];
  /** Callback to load the next page of results */
  onLoadMore?: () => void | Promise<void>;
  /** Whether more pages are available */
  hasMore?: boolean;
  /** Whether a fetch is currently in progress */
  isLoading?: boolean;
  /** How many rows from the end should trigger the look-ahead fetch (default: 2) */
  lookAheadOffset?: number;
  /** Give the first card the featured treatment below the desktop breakpoint. */
  featuredLabel?: string;
  className?: string;
}

export function VirtualizedVideoGrid({
  videos,
  onLoadMore,
  hasMore = false,
  isLoading = false,
  lookAheadOffset = 2,
  featuredLabel,
  className,
}: VirtualizedVideoGridProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mainScrollRef = useContext(MainScrollContext);
  const [columns, setColumns] = useState(1);
  const [isDesktopLayout, setIsDesktopLayout] = useState(false);
  const [measured, setMeasured] = useState(false);
  const [scrollMargin, setScrollMargin] = useState(0);
  const inFlightRef = useRef(false);
  const onLoadMoreRef = useRef(onLoadMore);
  const loadMoreTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep onLoadMore ref in sync
  useEffect(() => {
    onLoadMoreRef.current = onLoadMore;
  }, [onLoadMore]);

  // Reset inFlight guard when loading completes
  useEffect(() => {
    if (!isLoading) {
      inFlightRef.current = false;
    }
  }, [isLoading]);

  // Cleanup safety timeout on unmount
  useEffect(() => {
    return () => {
      if (loadMoreTimeoutRef.current) {
        clearTimeout(loadMoreTimeoutRef.current);
      }
    };
  }, []);

  // Measure actual available container width using ResizeObserver to ensure
  // exact columns and eliminate any cut-offs or overflow.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    function calcColumnsFromWidth(width: number) {
      // Mobile (<768px): always single column (no 2-column layout)
      if (window.innerWidth < 768) {
        return 1;
      }

      // Desktop/tablet (>=768px): start at 3 columns and scale up by container width
      if (width >= 1700) {
        return 6;
      } else if (width >= 1350) {
        return 5;
      } else if (width >= 1020) {
        return 4;
      } else {
        return 3;
      }
    }

    const updateLayout = (width?: number) => {
      const measuredWidth = width ?? el.getBoundingClientRect().width;
      if (measuredWidth > 0) {
        const desktop = window.innerWidth >= 768;
        const main = mainScrollRef?.current;
        const top = el.getBoundingClientRect().top;
        setScrollMargin(desktop && main ? top - main.getBoundingClientRect().top + main.scrollTop : top + window.scrollY);
        setIsDesktopLayout(desktop);
        setColumns(calcColumnsFromWidth(measuredWidth));
        setMeasured(true);
      }
    };

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const cr = entry.contentRect;
        if (cr.width > 0) {
          updateLayout(cr.width);
        }
      }
    });

    ro.observe(el);

    const handleWindowResize = () => updateLayout();
    window.addEventListener('resize', handleWindowResize);

    // Initial check
    updateLayout();

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', handleWindowResize);
    };
  }, [mainScrollRef]);

  // Split flat video list into rows of `columns` items
  const rows = useMemo(() => {
    const r: Video[][] = [];
    for (let i = 0; i < videos.length; i += columns) {
      r.push(videos.slice(i, i + columns));
    }
    return r;
  }, [videos, columns]);

  // Dynamic row height estimation based on column count
  const estimatedRowHeight = useMemo(() => {
    if (columns === 1) return 320;
    if (columns >= 4) return 300;
    return 330;
  }, [columns]);

  // 1. Desktop virtualizer (mounts to <main id="main-content"> scroll container)
  const elementVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => mainScrollRef?.current || document.getElementById('main-content'),
    estimateSize: () => estimatedRowHeight,
    overscan: 3,
    enabled: measured && isDesktopLayout,
    scrollMargin,
  });

  // 2. Mobile virtualizer (mounts to window scroll container, preserving perfect mobile scroll-away header)
  const windowVirtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize: () => estimatedRowHeight,
    overscan: 3,
    enabled: measured && !isDesktopLayout,
    scrollMargin,
  });

  const virtualizer = isDesktopLayout ? elementVirtualizer : windowVirtualizer;
  const virtualItems = virtualizer.getVirtualItems();

  const lastRenderedRowIndex =
    virtualItems.length > 0 ? virtualItems[virtualItems.length - 1].index : -1;

  // Virtualizer-aware load-more trigger
  useEffect(() => {
    if (!hasMore || isLoading || inFlightRef.current) return;
    if (lastRenderedRowIndex < 0 || rows.length === 0) return;
    if (!onLoadMoreRef.current) return;

    if (lastRenderedRowIndex >= rows.length - lookAheadOffset - 1) {
      inFlightRef.current = true;

      if (loadMoreTimeoutRef.current) clearTimeout(loadMoreTimeoutRef.current);
      loadMoreTimeoutRef.current = setTimeout(() => {
        inFlightRef.current = false;
      }, 15000);

      try {
        const result = onLoadMoreRef.current();
        if (result && typeof result.then === 'function') {
          result.catch(() => {}).finally(() => {
            inFlightRef.current = false;
            if (loadMoreTimeoutRef.current) {
              clearTimeout(loadMoreTimeoutRef.current);
              loadMoreTimeoutRef.current = null;
            }
          });
        }
      } catch {
        inFlightRef.current = false;
        if (loadMoreTimeoutRef.current) {
          clearTimeout(loadMoreTimeoutRef.current);
          loadMoreTimeoutRef.current = null;
        }
      }
    }
  }, [lastRenderedRowIndex, rows.length, hasMore, isLoading, lookAheadOffset]);

  // The browser can lay out and fetch the initial cards from HTML while the
  // virtualizer waits for its scroll container. Reuse the first row and card
  // keys so the first thumbnail stays mounted when measurement finishes.
  const virtualized = virtualItems.length > 0;
  const visibleRows = virtualized ? virtualItems : [{ key: 0, index: 0, start: 0 }];

  return (
    <div
      ref={containerRef}
      className={cn('w-full relative min-w-0 overflow-hidden [container-type:inline-size]', className)}
      style={virtualized ? { height: virtualizer.getTotalSize() } : undefined}
    >
      {visibleRows.map((virtualRow) => {
        const rowVideos = virtualized ? rows[virtualRow.index] : videos.slice(0, 12);
        if (!rowVideos) return null;

        return (
          <div
            key={virtualRow.key}
            data-index={virtualRow.index}
            ref={virtualized ? virtualizer.measureElement : undefined}
            className={cn('w-full min-w-0', virtualized && 'absolute top-0 left-0')}
            style={virtualized ? { transform: `translateY(${virtualRow.start - scrollMargin}px)` } : undefined}
          >
            {/* Fluid CSS grid with dynamic inline columns strictly matching rows splitting */}
            <div
              className="grid grid-cols-1 md:grid-cols-3 [@container(min-width:1020px)]:grid-cols-4 [@container(min-width:1350px)]:grid-cols-5 [@container(min-width:1700px)]:grid-cols-6 gap-3 md:gap-4 lg:gap-5 gap-y-5 md:gap-y-6 pb-5 md:pb-6"
              style={virtualized ? {
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              } : undefined}
            >
              {rowVideos.map((video, columnIndex) => {
                const firstRow = virtualRow.index === 0;
                const first = firstRow && columnIndex === 0;
                return (
                  <div key={video.id} className="w-full min-w-0 overflow-hidden">
                    {first && featuredLabel && (
                      <div className="md:hidden flex items-center justify-between px-0.5 mb-2 text-[11px]">
                        <span className="font-bold uppercase tracking-[0.12em] text-[#9c3529] dark:text-[#ffad95]">{featuredLabel}</span>
                        <span className="font-medium text-[var(--color-text-secondary)]">{videos.length} videos</span>
                      </div>
                    )}
                    <VideoCard
                      video={video}
                      layout={first && featuredLabel ? 'featured' : 'grid'}
                      priority={first}
                      eager={firstRow && columnIndex < columns}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
