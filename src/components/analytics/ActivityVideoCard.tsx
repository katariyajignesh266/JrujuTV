'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { PlayCircle } from 'lucide-react';
import { formatRelativeTime } from '@/lib/formatters';
import type { ActivityOccurrence } from '@/lib/activity/loadActivityDay';
import styles from './Progress.module.css';

export function ActivityVideoCard({ occurrence }: { occurrence: ActivityOccurrence }) {
  const router = useRouter();
  const { card, at } = occurrence;
  const [failedImage, setFailedImage] = useState('');
  const pct = card?.percent;
  const completed = pct != null && pct >= 95;
  const partial = pct != null && pct > 2 && !completed;
  const progress = completed ? '✓ Completed' : partial ? pct + '% watched' :
    pct == null ? 'Progress unavailable' : 'Just started';
  return (
    <button type="button" disabled={!card}
      onClick={() => card && router.push('/videos/' + encodeURIComponent(card.target) + '?resume=' + Math.floor(card.resume))}
      className={styles.videoCard}>
      <span className={styles.videoThumb}>
        {card?.thumbnail && card.thumbnail !== failedImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={card.thumbnail} alt="" loading="lazy" onError={() => setFailedImage(card.thumbnail)}
            />
        ) : <PlayCircle aria-hidden size={20} />}
        {pct != null && pct > 0 && <span className={styles.videoTrack}>
          <span style={{ width: pct + '%' }} />
        </span>}
      </span>
      <span className={styles.videoInfo}>
        <strong>{card ? card.title || 'Untitled video' : 'Video unavailable'}</strong>
        {card && <span>{card.channel || 'Channel unavailable'}</span>}
      </span>
      <span className={styles.videoMeta}>
        <span>{formatRelativeTime(at)}</span>
        {card && <span title="Most recently saved video progress" className={styles.videoProgress}>{progress}</span>}
      </span>
    </button>
  );
}
