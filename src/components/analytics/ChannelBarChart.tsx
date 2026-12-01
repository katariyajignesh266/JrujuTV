'use client';

import { useState } from 'react';
import { formatHours } from '@/lib/formatters';
import styles from './Progress.module.css';

interface ChannelBar {
  channel_id: string;
  channel_name: string;
  channel_thumbnail?: string;
  total_seconds: number;
}

function ChannelAvatar({ channel }: { channel: ChannelBar }) {
  const [failedImage, setFailedImage] = useState('');
  return (
    <span className={styles.channelAvatar} aria-hidden>
      {channel.channel_name.charAt(0).toUpperCase()}
      {channel.channel_thumbnail && channel.channel_thumbnail !== failedImage && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={channel.channel_thumbnail} alt="" loading="lazy" onError={() => setFailedImage(channel.channel_thumbnail!)} />
      )}
    </span>
  );
}

export function ChannelBarChart({ bars, className = '' }: { bars: ChannelBar[]; className?: string }) {
  if (!bars.length) return null;
  const maxSeconds = Math.max(...bars.map((channel) => channel.total_seconds), 1);
  return (
    <ol className={`${styles.ranking} ${className}`} aria-label="Watch time by channel">
      {bars.map((channel) => (
        <li key={channel.channel_id}>
          <ChannelAvatar channel={channel} />
          <div className={styles.channelStats}>
            <div className={styles.channelLabel}>
              <span title={channel.channel_name}>{channel.channel_name}</span>
              <strong>{formatHours(channel.total_seconds)}</strong>
            </div>
            <div className={styles.track} aria-hidden>
              <span style={{ width: `${100 * channel.total_seconds / maxSeconds}%` }} />
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}
