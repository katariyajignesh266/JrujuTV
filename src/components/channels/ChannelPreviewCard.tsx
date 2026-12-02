'use client';

import { useId, useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, Plus } from 'lucide-react';
import { categoryLabel, maxCategoryLength } from '@/lib/channelCategories';
import { ChannelAlreadyAddedError } from '@/lib/api/channels';
import { useParentChannels } from './ParentChannelsProvider';
import type { ChannelPreview } from '@/types/content';
import { formatCompactNumber } from '@/lib/formatters';
import { ChannelArtwork } from './ChannelArtwork';
import styles from './ChannelManager.module.css';

interface ChannelPreviewCardProps {
  preview: ChannelPreview;
  onAdded?: () => void;
  onBusyChange?: (busy: boolean) => void;
  searchResult?: boolean;
}

export function ChannelPreviewCard({ preview, onAdded, onBusyChange, searchResult }: ChannelPreviewCardProps) {
  const id = useId();
  const { categories, channels, add, categoryError, loadCategories } = useParentChannels();
  const [selection, setSelection] = useState('All');
  const [custom, setCustom] = useState('');
  const [isAdding, setAdding] = useState(false);
  const [saved, setSaved] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState('');
  const category = categoryLabel(selection || custom);
  const alreadyAdded = saved || preview.already_added || channels?.some((item) => item.youtube_channel_id === preview.youtube_channel_id);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (alreadyAdded || isAdding || !category) return;
    setAdding(true);
    onBusyChange?.(true);
    setError('');
    try {
      await add(preview, category);
      setSaved(true);
      onAdded?.();
    } catch (err) {
      if (err instanceof ChannelAlreadyAddedError) setSaved(true);
      else setError(err instanceof Error ? err.message : 'Could not add channel. Try again.');
    } finally {
      setAdding(false);
      onBusyChange?.(false);
    }
  }

  return (
    <section className={styles.preview} data-search={searchResult} aria-label={preview.title}>
      <div className={styles.previewHead}>
        <ChannelArtwork src={preview.thumbnail_url} className={styles.artwork} />
        <div>
          <h3>{preview.title}</h3>
          {preview.handle && <p className={styles.handle}>{preview.handle}</p>}
          <p className={styles.metrics}>
            {!preview.subscribers_hidden && (searchResult || preview.subscriber_count > 0) && <span>{formatCompactNumber(preview.subscriber_count)} subscribers</span>}
            {Number.isFinite(preview.video_count) && <span>{preview.video_count.toLocaleString()} {preview.video_count === 1 ? 'video' : 'videos'}</span>}
          </p>
        </div>
      </div>
      {preview.description && <div className={styles.channelDescription}>
        <p id={id + '-about'}>{expanded || preview.description.length <= 150
          ? preview.description : preview.description.slice(0, 150).trimEnd() + '…'}</p>
        {preview.description.length > 150 && <button type="button" aria-expanded={expanded} aria-controls={id + '-about'}
          onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : 'Read more'}</button>}
      </div>}
      {!searchResult && preview.uploads_playlist_id && <details className={styles.playlist}>
        <summary>Uploads playlist ID</summary><code>{preview.uploads_playlist_id}</code>
      </details>}
      {alreadyAdded ? (
        <p className={styles.success} role="status"><CheckCircle2 size={16} aria-hidden="true" />Already added</p>
      ) : (
        <form onSubmit={submit} className={styles.assign}>
          <label htmlFor={id}>Channel category</label>
          <select id={id} value={selection} disabled={isAdding} onChange={(event) => setSelection(event.target.value)}>
            <option>All</option>
            {categories.map((name) => <option key={name}>{name}</option>)}
            <option value="">＋ Create a category…</option>
          </select>
          {!selection && <label className={styles.customCategory}>New category name
            <input autoFocus required maxLength={maxCategoryLength} placeholder="e.g. Funny" value={custom} disabled={isAdding}
              onChange={(event) => setCustom(event.target.value)} />
          </label>}
          {categoryError && <p className={styles.error}>Saved categories couldn’t load. <button type="button" onClick={loadCategories}>Retry</button></p>}
          <button type="submit" className={styles.primary} disabled={isAdding || !category}>
            {isAdding ? <Loader2 size={16} aria-hidden="true" className={styles.spinning} /> : <Plus size={17} aria-hidden="true" />}
            {isAdding ? 'Adding channel…' : searchResult ? 'Add channel' : 'Add to your channels'}
          </button>
        </form>
      )}
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </section>
  );
}
