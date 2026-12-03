// src/features/shorts/components/ShortsContainer.tsx
'use client';

import React, { useRef, useEffect, useLayoutEffect, useCallback, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { selectActivityVideo } from '@/lib/activity/childActivity';
import { useAuthStore } from '@/store/authStore';
import { shortsSoundMuted, useShortsFeatureStore } from '../store/shortsStore';
import { useShortsFeedQuery } from '../hooks/useShortsFeedQuery';
import { useShortsPlayerPool } from '../hooks/useShortsPlayerPool';
import { useShortsV2PlayerPool } from '../hooks/useShortsV2PlayerPool';
import { ShortsItem } from './ShortsItem';
import { ShortsEmptyState } from './ShortsEmptyState';
import { ShortsDebugOverlay } from './ShortsDebugOverlay';
import { ShortVideo } from '../types';
import { ShortsLoading, ShortsStage } from './ShortsStage';
import { ShortsQueue } from './ShortsQueue';
import styles from './Shorts.module.css';

export function ShortsContainer() {
  const { initialized } = useAuthStore();
  const { activeIndex, setActiveIndex, markVideoUnplayable, autoplayMuted } = useShortsFeatureStore();

  const isV2FeatureFlag = process.env.NEXT_PUBLIC_SHORTS_V2 !== 'false';
  const [isDebugMode, setIsDebugMode] = useState(false);
  const [v2FallbackMap, setV2FallbackMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const searchParams = new URLSearchParams(window.location.search);
      setIsDebugMode(searchParams.get('debug') === '1');
    }
  }, []);

  const {
    videos,
    loading,
    loadFailed,
    loadingMore,
    loadMore, moreFailed,
    replayShorts,
    refetch,
  } = useShortsFeedQuery(initialized);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const isWheelingRef = useRef(false);

  const scrollToIndex = useCallback(
    (index: number) => {
      const container = scrollContainerRef.current;
      if (!container || index < 0 || index >= videos.length) return;
      const targetTop = index * container.clientHeight;
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const distant = Math.abs(container.scrollTop - targetTop) > container.clientHeight * 1.5;
      container.scrollTo({ top: targetTop, behavior: reduceMotion || distant ? 'instant' : 'smooth' });
    },
    [videos.length]
  );

  const handleNext = useCallback(() => {
    if (activeIndex < videos.length - 1) {
      scrollToIndex(activeIndex + 1);
    }
  }, [activeIndex, videos.length, scrollToIndex]);

  const handlePrev = useCallback(() => {
    if (activeIndex > 0) {
      scrollToIndex(activeIndex - 1);
    }
  }, [activeIndex, scrollToIndex]);

  // Helper to check if a video item qualifies for V2
  const isVideoV2 = useCallback(
    (video: ShortVideo | undefined) => {
      if (!isV2FeatureFlag) return false;
      if (!video || v2FallbackMap[video.id]) return false;
      return !!video?.storage_url && video?.media_status === 'ready';
    },
    [isV2FeatureFlag, v2FallbackMap]
  );

  const handleSkipError = useCallback(
    (index: number) => {
      const vid = videos[index];
      // If error occurs on V2 and YouTube ID is available, fall back to V1 seamlessly!
      if (isVideoV2(vid) && vid?.youtube_video_id) {
        console.warn(`[ShortsContainer] V2 playback failed on index ${index}. Switching to V1 YouTube fallback.`);
        setV2FallbackMap((prev) => ({ ...prev, [vid.id]: true }));
        return;
      }

      // Mark unplayable in session store immediately so it never repeats
      if (vid?.id) markVideoUnplayable(vid.id);
      if (vid?.youtube_video_id) markVideoUnplayable(vid.youtube_video_id);

      // If active video fails completely, auto-advance silently to next short within < 500ms
      if (index === activeIndex && activeIndex < videos.length - 1) {
        scrollToIndex(activeIndex + 1);
      }
    },
    [videos, activeIndex, isVideoV2, markVideoUnplayable, scrollToIndex]
  );

  const currentVideo = videos[activeIndex];
  const isCurrentActiveV2 = isVideoV2(currentVideo);
  const youtube = useShortsPlayerPool(isCurrentActiveV2 ? undefined : currentVideo, activeIndex, handleSkipError);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const { attachPlayer } = youtube;
  const attachSurface = useCallback((el: HTMLDivElement | null) => {
    surfaceRef.current = el;
    attachPlayer(el);
  }, [attachPlayer]);

  // Keep the iframe in the same DOM node. Its box scrolls with the selected
  // card, including when the caption wraps or the phone changes orientation.
  useLayoutEffect(() => {
    const track = scrollContainerRef.current;
    const target = itemRefs.current[activeIndex]?.querySelector('[data-aperture]');
    const surface = surfaceRef.current;
    if (!track || !target || !surface) return;
    const align = () => {
      const box = target.getBoundingClientRect();
      const root = track.getBoundingClientRect();
      Object.assign(surface.style, {
        top: (box.top - root.top + track.scrollTop) + 'px', left: (box.left - root.left) + 'px',
        width: box.width + 'px', height: box.height + 'px',
      });
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(target);
    observer.observe(track);
    return () => observer.disconnect();
  }, [activeIndex, currentVideo, isCurrentActiveV2]);

  // V2 Native Video Pool (Instant, Zero-Spinner)
  const {
    attachV2Container,
    firstFrameMap: v2FirstFrameMap,
    errorMap: v2ErrorMap,
    progressMap: v2ProgressMap,
    statusMap: v2StatusMap,
    togglePlayback: toggleV2Playback,
    syncSound: syncNativeSound,
    retryVideo: retryV2Video,
    debugInfo: v2DebugInfo,
  } = useShortsV2PlayerPool(videos, isVideoV2, handleSkipError);

  // Determine active item engine
  useEffect(() => {
    if (currentVideo) selectActivityVideo(currentVideo.youtube_video_id || currentVideo.id);
  }, [currentVideo]);
  const toggleSound = () => {
    useShortsFeatureStore.getState().setMuted(!shortsSoundMuted());
    if (isCurrentActiveV2) syncNativeSound();
    else youtube.syncSound();
  };

  // 1. Primary IntersectionObserver to detect currently visible Short
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || videos.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        // An adjacent card touching the viewport edge may report
        // isIntersecting with zero visible pixels on the first notification.
        if (container.clientHeight && entries.some(entry => entry.intersectionRatio >= 0.5)) {
          const centered = Math.round(container.scrollTop / container.clientHeight);
          setActiveIndex(Math.max(0, Math.min(centered, videos.length - 1)));
        }
      },
      {
        root: container,
        threshold: 0.5,
      }
    );

    itemRefs.current.forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => {
      observer.disconnect();
    };
  }, [videos, setActiveIndex]);

  // 2. Programmatic Snap Center Alignment Fallback (Observer is authoritative for activeIndex)
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    let snapTimeout: NodeJS.Timeout | null = null;

    const handleScrollSnapCheck = () => {
      const h = container.clientHeight;
      if (h <= 0) return;

      const currentTop = container.scrollTop;
      const targetIndex = Math.round(currentTop / h);

      if (snapTimeout) clearTimeout(snapTimeout);
      snapTimeout = setTimeout(() => {
        const targetTop = targetIndex * h;
        if (Math.abs(container.scrollTop - targetTop) > 2) {
          container.scrollTo({ top: targetTop, behavior: 'smooth' });
        }
        if (targetIndex >= 0 && targetIndex < videos.length) {
          setActiveIndex(targetIndex);
        }
      }, 150);
    };

    container.addEventListener('scroll', handleScrollSnapCheck, { passive: true });
    return () => {
      container.removeEventListener('scroll', handleScrollSnapCheck);
      if (snapTimeout) clearTimeout(snapTimeout);
    };
  }, [videos.length, setActiveIndex]);

  // 3. Infinite Feed Sentinel: triggers loadMore before user reaches bottom
  useEffect(() => {
    const sentinel = sentinelRef.current;
    const container = scrollContainerRef.current;
    if (!sentinel || !container) return;

    const sentinelObserver = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          loadMore();
        }
      },
      {
        root: container,
        rootMargin: '600px',
      }
    );

    sentinelObserver.observe(sentinel);
    return () => sentinelObserver.disconnect();
  }, [loading, loadMore]);

  // 4. Desktop keyboard navigation (Arrow Up / Arrow Down)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey ||
          (target instanceof HTMLElement && target !== document.body && !target.closest('#main-content'))) return;
      if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        handlePrev();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleNext, handlePrev]);

  // 5. Desktop mouse wheel debounced navigation
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) < 30) return;
      if (isWheelingRef.current) {
        e.preventDefault();
        return;
      }

      isWheelingRef.current = true;
      e.preventDefault();

      if (e.deltaY > 0) {
        handleNext();
      } else {
        handlePrev();
      }

      setTimeout(() => {
        isWheelingRef.current = false;
      }, 450);
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [handleNext, handlePrev]);

  return (
    <ShortsStage onSound={!loading && !loadFailed && videos.length ? toggleSound : undefined}>
      {isDebugMode && (
        <ShortsDebugOverlay
          debugInfo={v2DebugInfo}
          isV2Enabled={isV2FeatureFlag}
          activeEngine={isCurrentActiveV2 ? 'V2 (Native R2/CDN)' : 'V1 (YouTube IFrame)'}
          currentMediaStatus={currentVideo?.media_status || 'none'}
          currentStorageUrl={currentVideo?.storage_url || null}
          currentVideoId={currentVideo?.id || currentVideo?.youtube_video_id || ''}
          totalLoaded={videos.length}
          v1DiagnosticLogs={Array.from(youtube.logs.values())}
          v1ErrorMap={youtube.error ? { [activeIndex]: youtube.error } : {}}
          v2ErrorMap={v2ErrorMap}
        />
      )}
      {loading ? <ShortsLoading /> : loadFailed || !videos.length ? (
        <ShortsEmptyState loadFailed={loadFailed} onRetry={refetch} onReplay={replayShorts} />
      ) : (
        <div className={styles.viewer}>
          <div ref={scrollContainerRef} id="shorts-track" tabIndex={0} role="feed"
            aria-label="Shorts video feed" className={`shorts-container-track ${styles.track}`}>
            {currentVideo && !isCurrentActiveV2 && <div ref={attachSurface} className={styles.youtubeSurface}
              style={{ visibility: youtube.error ? 'hidden' : 'visible' }} />}
            {videos.map((video, index) => {
              const isV2 = isVideoV2(video);
              const active = index === activeIndex;
              const status = isV2 ? v2StatusMap[index] : active ? youtube.status : 'IDLE';
              return (
                <div key={video.id || video.youtube_video_id} data-index={index}
                  ref={(el) => { itemRefs.current[index] = el; }}
                  className={`shorts-snap-card ${styles.snap}`}>
                  <ShortsItem
                    video={video}
                    index={index}
                    isActive={index === activeIndex}
                    isMounted={index >= activeIndex - 1 && index <= activeIndex + 2}
                    isV2={isV2}
                    hasFrame={isV2 ? !!v2FirstFrameMap[index] : active && youtube.hasFrame}
                    isPlaying={status === 'PLAYING'}
                    progressPercent={isV2 ? v2ProgressMap[index] ?? 0 : active ? youtube.progress : 0}
                    errorMessage={isV2 ? v2ErrorMap[index] ?? null : active ? youtube.error : null}
                    onAttachV2Container={attachV2Container}
                    onGestureTap={autoplayMuted ? toggleSound : isV2 ? toggleV2Playback : youtube.togglePlayback}
                    onTogglePlayback={isV2 ? toggleV2Playback : youtube.togglePlayback}
                    onRetry={() => isV2 ? retryV2Video(index) : youtube.retry()}
                  />
                </div>
              );
            })}
            <div ref={sentinelRef} className={styles.sentinel}>
              {loadingMore && <LoaderCircle size={16} aria-label="Loading more shorts" />}
            </div>
            {moreFailed && <button type="button" onClick={loadMore} className={styles.secondaryButton}>Retry loading more Shorts</button>}
          </div>
          <ShortsQueue videos={videos} activeIndex={activeIndex} onSelect={scrollToIndex} />
        </div>
      )}
    </ShortsStage>
  );
}
