import type { ReactNode } from 'react';
import { Plus, ShieldCheck, Smartphone } from 'lucide-react';
import styles from './DeviceControl.module.css';

export function DeviceHeader({ children }: { children: ReactNode }) {
  return <header className={styles.hero}>
    <div className={styles.heroIcon}><ShieldCheck size={32} strokeWidth={1.6} /></div>
    <h1>Device Control</h1>
    {children}
  </header>;
}

export function DeviceToolbar({ children, onLink }: { children: ReactNode; onLink?: () => void }) {
  return <div className={styles.toolbar}>
    <div className={styles.deviceSelect}><Smartphone size={24} /><label>Linked device
      {children}
    </label></div>
    <button className={styles.primary} disabled={!onLink} onClick={onLink}><Plus size={17} /> Link device</button>
  </div>;
}

export function Skeleton() {
  return <div className={styles.skeleton} aria-label="Loading device information" role="status"><span /><span /></div>;
}

// Safe to prefetch before the server has verified the parent and loaded the family.
export function PendingDashboard() {
  return <div className={styles.dashboard} aria-busy="true">
    <DeviceHeader>
      <div className={styles.childSelect} aria-hidden="true"><span>Child<span className={styles.childPlaceholder} /></span></div>
    </DeviceHeader>
    <DeviceToolbar><strong>Loading devices…</strong></DeviceToolbar>
    <Skeleton />
  </div>;
}
