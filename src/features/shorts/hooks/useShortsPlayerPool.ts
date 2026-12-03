'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { confirmedPlayback, pauseActivity } from '@/lib/activity/childActivity';
import { recordShortProgress, reportUnplayableShort } from '../api/shortsApi';
import { shortsSoundMuted, useShortsFeatureStore } from '../store/shortsStore';
import type { ShortDiagnosticLog, ShortPlaybackState, ShortVideo } from '../types';

declare global {
  interface Window {
    YT: any;
    onYouTubeIframeAPIReady: (() => void) | undefined;
  }
}

let api: Promise<void> | undefined;
export function loadYouTubeIframeApi() {
  if (window.YT?.Player) return Promise.resolve();
  if (!api) {
    api = new Promise<void>((resolve, reject) => {
      const previous = window.onYouTubeIframeAPIReady;
      const script = document.createElement('script');
      const fail = () => {
        clearTimeout(timer);
        script.remove();
        if (window.onYouTubeIframeAPIReady === ready) window.onYouTubeIframeAPIReady = previous;
        api = undefined;
        reject(new Error('YouTube player could not load'));
      };
      const ready = () => { clearTimeout(timer); previous?.(); resolve(); };
      const timer = setTimeout(fail, 15000);
      window.onYouTubeIframeAPIReady = ready;
      script.onerror = fail;
      script.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(script);
    });
  }
  return api;
}

function applyVolume(player: any) {
  if (shortsSoundMuted()) player.mute();
  else {
    player.setVolume(100);
    player.unMute();
  }
}

interface Selection {
  video: ShortVideo;
  index: number;
  started: number;
  state: ShortPlaybackState;
  userPaused: boolean;
  needsGesture: boolean;
  watched: number;
  percent: number;
  recorded: boolean;
}

export function useShortsPlayerPool(video: ShortVideo | undefined, index: number, skip: (index: number) => void) {
  const [host, attachPlayer] = useState<HTMLDivElement | null>(null);
  const player = useRef<any>(null);
  const active = useRef<Selection | null>(null);
  const ready = useRef(false);
  const logs = useRef(new Map<number, ShortDiagnosticLog>());
  const onSkip = useRef(skip);
  onSkip.current = skip;
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState<ShortPlaybackState>('IDLE');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [hasFrame, setHasFrame] = useState(false);

  const transition = useCallback((state: ShortPlaybackState, message?: string, code?: number) => {
    const current = active.current;
    if (!current) return;
    current.state = state;
    setStatus(state);
    const log = logs.current.get(current.index);
    if (log) {
      log.state = state;
      log.stateTransitions.push({ state, timestamp: Date.now() });
      if (state === 'PLAYING' && log.timeToFirstFrameMs === null) log.timeToFirstFrameMs = Math.round(performance.now() - current.started);
      if (message) { log.errorMessage = message; log.errorCode = code ?? null; }
    }
    if (message) setError(message);
  }, []);

  const start = useCallback(() => {
    const p = player.current;
    const current = active.current;
    if (!p || !ready.current || !current || current.userPaused) return;
    applyVolume(p);
    if (p.getVideoData()?.video_id === current.video.youtube_video_id) p.playVideo();
    else p.loadVideoById(current.video.youtube_video_id);
  }, []);

  useLayoutEffect(() => {
    setError(null);
    setProgress(0);
    setHasFrame(false);
    if (!video) { active.current = null; return; }
    const current: Selection = { video, index, started: performance.now(), state: 'LOADING', userPaused: false,
      needsGesture: false, watched: 0, percent: 0, recorded: false };
    active.current = current;
    logs.current.set(index, {
      index, videoId: video.id, youtubeId: video.youtube_video_id, source: 'V1', state: 'LOADING',
      stateTransitions: [], errorCode: null, errorMessage: null, timeToFirstFrameMs: null,
      poolState: 'ACTIVE', watchdogTriggered: false, timestamp: new Date().toISOString(),
    });
    transition('LOADING');
    start();
    return () => {
      pauseActivity(video.youtube_video_id);
      if (current.watched) void recordShortProgress(video.id, current.watched, current.percent);
      active.current = null;
      if (ready.current) player.current?.pauseVideo();
    };
  }, [video, index, revision, start, transition]);

  useEffect(() => {
    if (!host) return;
    let disposed = false;
    let instance: any;
    let frame: HTMLIFrameElement | undefined;
    const matches = (target: any) => !disposed && !!active.current && target === instance &&
      target.getVideoData()?.video_id === active.current.video.youtube_video_id;
    loadYouTubeIframeApi().then(() => {
      if (disposed || !active.current) return;
      const params = new URLSearchParams({ enablejsapi: '1', playsinline: '1', controls: '0',
        fs: '0', rel: '0', origin: location.origin });
      frame = document.createElement('iframe');
      frame.title = 'YouTube Shorts player';
      frame.allow = 'autoplay; encrypted-media; picture-in-picture';
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      frame.src = 'https://www.youtube.com/embed/' + active.current.video.youtube_video_id + '?' + params;
      host.replaceChildren(frame);
      instance = new window.YT.Player(frame, { events: {
        onReady: () => {
          if (disposed) return;
          ready.current = true;
          start();
        },
        onAutoplayBlocked: () => {
          const current = active.current;
          if (disposed || !current || current.userPaused || !ready.current) return;
          const id = instance.getVideoData()?.video_id;
          if (id && id !== current.video.youtube_video_id) return;
          if (!shortsSoundMuted()) {
            useShortsFeatureStore.getState().setAutoplayMuted(true);
            instance.mute();
            instance.playVideo();
          } else {
            current.needsGesture = true;
            transition('PAUSED');
          }
        },
        onStateChange: ({ target, data }: { target: any; data: number }) => {
          if (!matches(target)) return;
          const current = active.current!;
          if (data !== 1) pauseActivity(current.video.youtube_video_id);
          switch (data) {
            case 1:
              if (current.userPaused) { target.pauseVideo(); break; }
              current.needsGesture = false;
              setHasFrame(true);
              setError(null);
              transition('PLAYING');
              confirmedPlayback(current.video.youtube_video_id, current.video.title);
              break;
            case 2: transition('PAUSED'); break;
            case 3: transition('WAITING'); break;
            case 0:
              if (!current.userPaused) { target.seekTo(0, true); target.playVideo(); }
              break;
          }
        },
        onError: ({ target, data }: { target: any; data: number }) => {
          const current = active.current;
          if (disposed || !current || target !== instance) return;
          const id = target.getVideoData()?.video_id;
          if (id && id !== current.video.youtube_video_id) return;
          pauseActivity(current.video.youtube_video_id);
          const permanent = [100, 101, 150].includes(data);
          transition('ERROR', permanent ? 'This video is unavailable in the YouTube player.' : 'YouTube could not start this video.', data);
          if (permanent) {
            void reportUnplayableShort(current.video.id, 'youtube_error_' + data);
            onSkip.current(current.index);
          }
        },
      } });
      player.current = instance;
    }).catch(() => { if (!disposed) transition('ERROR', 'Could not connect to the YouTube player.'); });

    const timer = setInterval(() => {
      const current = active.current;
      if (!current || current.userPaused || current.needsGesture) return;
      if (current.state === 'LOADING' && performance.now() - current.started > 20000) {
        transition('ERROR', 'YouTube is taking too long to respond. Try again.');
      }
      if (!ready.current || !matches(instance) || instance.getPlayerState() !== 1) return;
      const duration = instance.getDuration() || current.video.duration_seconds;
      if (!duration) return;
      const percent = Math.min(100, Math.round(100 * instance.getCurrentTime() / duration));
      setProgress(percent);
      current.percent = Math.max(current.percent, percent);
      current.watched++;
      if (percent >= 50 && !current.recorded) {
        current.recorded = true;
        void recordShortProgress(current.video.id, current.watched, current.percent);
        current.watched = 0;
      }
    }, 1000);
    return () => {
      disposed = true;
      ready.current = false;
      player.current = null;
      clearInterval(timer);
      instance?.destroy();
      frame?.remove();
    };
  }, [host, revision, start, transition]);

  const togglePlayback = () => {
    const current = active.current;
    if (!ready.current || !current) return;
    if (['PLAYING', 'WAITING'].includes(current.state)) {
      current.userPaused = true;
      player.current.pauseVideo();
    } else {
      current.userPaused = false;
      start();
    }
  };

  const syncSound = () => {
    if (!ready.current || !active.current) return;
    applyVolume(player.current);
    if (!active.current.userPaused && player.current.getPlayerState() !== 1) start();
  };
  return { attachPlayer, status, hasFrame, progress, error, togglePlayback, syncSound,
    retry: () => setRevision(value => value + 1), logs: logs.current };
}
