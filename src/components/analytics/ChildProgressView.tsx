'use client';

import { useState, useEffect, useId } from 'react';
import {
  ArrowLeft,
  BarChart2,
  Clock,
  Sun,
  ChevronDown,
  Loader2,
  Tv2,
  X,
} from 'lucide-react';
import { FamilyDialog } from '@/components/shared/FamilyDialog';
import { FamilyAvatar } from '@/components/shared/FamilyAvatar';
import { formatWatchDuration } from '@/lib/formatters';
import { DailyActivityCalendar } from './DailyActivityCalendar';
import { ChannelBarChart } from './ChannelBarChart';
import styles from './Progress.module.css';

// ─── Types ────────────────────────────────────────────────────────────────────
interface ChannelEntry {
  channel_id: string;
  channel_name: string;
  channel_thumbnail?: string;
  total_seconds: number;
}

interface WatchSummary {
  lifetime_seconds: number;
  today_seconds: number;
  top_channels: ChannelEntry[];
  total_channel_count: number;
}

interface ChildProgressViewProps {
  /** The child whose data is being shown */
  childId: string;
  /** Access token to call edge functions with */
  accessToken: string;
}

interface ProgressDialogProps extends ChildProgressViewProps {
  title: string;
  subtitle: string;
  avatarIndex?: number;
  onBack?: () => void;
  onClose: () => void;
}

export function ProgressDialog({ title, subtitle, childId, accessToken, avatarIndex, onBack, onClose }: ProgressDialogProps) {
  const titleId = useId();
  return (
    <FamilyDialog labelledBy={titleId} onClose={onClose} className={styles.dialog}>
      <header className={styles.header}>
        {onBack && (
          <button type="button" className={styles.iconButton} onClick={onBack} aria-label="Back to Manage Children">
            <ArrowLeft size={18} />
          </button>
        )}
        {avatarIndex !== undefined ? <FamilyAvatar name={title} index={avatarIndex} /> :
          <span className={styles.headerMark} aria-hidden><BarChart2 size={23} /></span>}
        <div className={styles.identity}>
          <h2 id={titleId}>{title}</h2>
          <p>{subtitle}</p>
        </div>
        <button type="button" className={styles.iconButton} onClick={onClose} aria-label={onBack ? 'Close child activity' : 'Close Your Progress'}>
          <X size={18} />
        </button>
      </header>
      <div className={styles.scrollBody}>
        <ChildProgressView childId={childId} accessToken={accessToken} />
      </div>
    </FamilyDialog>
  );
}

export function ChildProgressView({ childId, accessToken }: ChildProgressViewProps) {


  // Summary state
  const [summary, setSummary] = useState<WatchSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryRetry, setSummaryRetry] = useState(0);

  // All-channels expand state
  const [showAllChannels, setShowAllChannels] = useState(false);
  const [allChannels, setAllChannels] = useState<ChannelEntry[] | null>(null);
  const [allChannelsLoading, setAllChannelsLoading] = useState(false);
  const [allChannelsError, setAllChannelsError] = useState(false);

  const authHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${accessToken}`,
  };
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (anonKey) {
    authHeaders['apikey'] = anonKey;
  }

  // ── Fetch summary (lifetime + today + top-5 channels) ─────────────────────
  useEffect(() => {
    let cancelled = false;
    async function fetchSummary() {
      if (!childId || !accessToken) return;
      setSummaryLoading(true);
      setSummaryError(null);
      try {
        const res = await fetch('/api/watch-summary', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ child_id: childId }),
        });
        const data = await res.json().catch(() => null);
        if (!cancelled) {
          if (res.ok && data) {
            setSummary(data);
          } else {
            setSummaryError(data?.error ?? 'Failed to load summary');
          }
        }
      } catch {
        if (!cancelled) setSummaryError('Network error');
      } finally {
        if (!cancelled) setSummaryLoading(false);
      }
    }
    fetchSummary();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [childId, accessToken, summaryRetry]);

  // ── All-channels fetch ────────────────────────────────────────────────────
  const fetchAllChannels = async () => {
    setAllChannelsLoading(true);
    setAllChannelsError(false);
    try {
      const res = await fetch('/api/watch-channels', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ child_id: childId }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data?.channels)) setAllChannels(data.channels);
      else setAllChannelsError(true);
    } catch {
      setAllChannelsError(true);
    } finally {
      setAllChannelsLoading(false);
    }
  };

  const handleToggleAllChannels = () => {
    setShowAllChannels(!showAllChannels);
    if (!showAllChannels && !allChannels && !allChannelsLoading) void fetchAllChannels();
  };

  const displayedChannels = showAllChannels
    ? (allChannels ?? summary?.top_channels ?? [])
    : (summary?.top_channels ?? []);

  return (
    <div className={styles.overview}>
      <dl className={styles.metrics} aria-label="Watch time" aria-busy={summaryLoading}>
        {[
          { label: 'Total watched', icon: Clock, seconds: summary?.lifetime_seconds },
          { label: 'Today', icon: Sun, seconds: summary?.today_seconds },
        ].map(({ label, icon: Icon, seconds }) => (
          <div key={label} className={styles.metric}>
            <dt><Icon size={17} aria-hidden /> {label}</dt>
            <dd>{summaryLoading ? <span className={styles.metricPlaceholder} aria-label="Loading" /> :
              seconds == null ? '—' : formatWatchDuration(seconds)}</dd>
          </div>
        ))}
      </dl>

      <section className={styles.card} aria-label="Top Channels">
        <div className={styles.sectionHeading}>
          <h3><Tv2 size={18} aria-hidden />Top Channels</h3>
          {(summary?.total_channel_count ?? 0) > 5 && (
            <button type="button" aria-expanded={showAllChannels} onClick={handleToggleAllChannels} className={styles.expandButton}>
              {showAllChannels ? 'Show less' : `View all (${summary!.total_channel_count})`}
              <ChevronDown size={14} aria-hidden />
            </button>
          )}
        </div>
        {summaryLoading ? (
          <div role="status" aria-label="Loading channels" className={styles.skeletonList}>
            {[1, 2, 3].map((i) => <span key={i} />)}
          </div>
        ) : summaryError ? (
          <div role="alert" className={styles.status}>
            <p>{summaryError}</p>
            <button type="button" onClick={() => setSummaryRetry((n) => n + 1)}>Retry</button>
          </div>
        ) : displayedChannels.length === 0 ? (
          <p className={styles.status}>No channels watched yet.</p>
        ) : (
          <>
            <ChannelBarChart bars={displayedChannels} />
            {showAllChannels && allChannelsLoading && (
              <div role="status" aria-label="Loading all channels" className={styles.status}><Loader2 size={18} className="animate-spin" /></div>
            )}
            {showAllChannels && allChannelsError && (
              <div role="alert" className={styles.status}>Couldn’t load all channels. <button type="button" onClick={fetchAllChannels}>Retry</button></div>
            )}
          </>
        )}
      </section>
      <DailyActivityCalendar childId={childId} accessToken={accessToken} />
    </div>
  );
}
