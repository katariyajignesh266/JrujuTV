// src/features/shorts/store/shortsStore.ts
'use client';

import { create } from 'zustand';

interface ShortsStoreState {
  // An explicit preference survives navigation. A browser denial is temporary.
  isMuted: boolean;
  setMuted: (muted: boolean) => void;
  autoplayMuted: boolean;
  setAutoplayMuted: (blocked: boolean) => void;

  // Active item tracking
  activeIndex: number;
  setActiveIndex: (index: number) => void;

  // Session-level unplayable blacklist (immediately pruned without waiting for DB migration)
  unplayableVideoIds: Set<string>;
  markVideoUnplayable: (idOrYoutubeId: string) => void;
}

export const useShortsFeatureStore = create<ShortsStoreState>((set) => ({
  isMuted: false,
  setMuted: (muted) => set({ isMuted: muted, autoplayMuted: false }),
  autoplayMuted: false,
  setAutoplayMuted: (autoplayMuted) => set({ autoplayMuted }),

  activeIndex: 0,
  setActiveIndex: (index) => set({ activeIndex: index }),

  unplayableVideoIds: new Set<string>(),
  markVideoUnplayable: (idOrYoutubeId: string) =>
    set((state) => {
      const next = new Set(state.unplayableVideoIds);
      next.add(idOrYoutubeId);
      return { unplayableVideoIds: next };
    }),
}));

export function shortsSoundMuted() {
  const { isMuted, autoplayMuted } = useShortsFeatureStore.getState();
  return isMuted || autoplayMuted;
}

export function enterShorts() {
  useShortsFeatureStore.getState().setAutoplayMuted(false);
}
