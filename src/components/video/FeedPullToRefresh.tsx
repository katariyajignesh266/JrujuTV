'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';

const REFRESH_DISTANCE = 72;

export function FeedPullToRefresh({ children }: { children: ReactNode }) {
  const feedRef = useRef<HTMLDivElement>(null);
  const [pull, setPull] = useState(0);

  useEffect(() => {
    const feed = feedRef.current;
    if (!feed) return;

    let start: Touch | null = null;
    let distance = 0;

    function reset() {
      start = null;
      distance = 0;
      setPull(0);
    }

    function onStart(event: TouchEvent) {
      if (event.touches.length !== 1 || window.scrollY > 0 || window.innerWidth >= 768) {
        reset();
        return;
      }
      start = event.touches[0];
      distance = 0;
    }

    function onMove(event: TouchEvent) {
      if (!start) return;
      const touch = event.touches[0];
      const dy = touch.clientY - start.clientY;
      if (event.touches.length !== 1 || !event.cancelable || window.scrollY > 0 ||
          dy <= 0 || Math.abs(touch.clientX - start.clientX) > dy) {
        reset();
        return;
      }

      // Claim only a downward pull at the top so the browser doesn't also reload.
      event.preventDefault();
      distance = Math.min(dy, REFRESH_DISTANCE);
      setPull(distance);
    }

    function onEnd() {
      if (start && distance >= REFRESH_DISTANCE) {
        start = null;
        window.location.reload();
      } else {
        reset();
      }
    }

    feed.addEventListener('touchstart', onStart, { passive: true });
    feed.addEventListener('touchmove', onMove, { passive: false });
    feed.addEventListener('touchend', onEnd);
    feed.addEventListener('touchcancel', reset);
    return () => {
      feed.removeEventListener('touchstart', onStart);
      feed.removeEventListener('touchmove', onMove);
      feed.removeEventListener('touchend', onEnd);
      feed.removeEventListener('touchcancel', reset);
    };
  }, []);

  return (
    <div ref={feedRef}>
      {pull > 0 && (
        <div
          role="status"
          className="pointer-events-none fixed inset-x-0 top-[52px] z-40 flex justify-center md:hidden"
          style={{ transform: `translateY(${pull / 2}px)` }}
        >
          <span className="grid h-9 w-9 place-items-center rounded-full bg-[var(--color-bg-elevated)] text-[var(--family-accent)] shadow-md">
            <RefreshCw size={18} aria-hidden="true" className="motion-safe:animate-spin" />
            <span className="sr-only">{pull >= REFRESH_DISTANCE ? 'Release to refresh' : 'Pull to refresh'}</span>
          </span>
        </div>
      )}
      <div className="space-y-4 pb-16">{children}</div>
    </div>
  );
}
