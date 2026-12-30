'use client';

import { ArrowRight, Bell, Download, Play, Settings, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { usePWAStore } from '@/store/pwaStore';
import { useUIStore } from '@/store/uiStore';
import { FamilyDialog } from './FamilyDialog';
import { IconButton } from './IconButton';
import styles from './NotificationBell.module.css';

export function NotificationBell() {
  const open = useUIStore((state) => state.notifOpen);
  const toggle = useUIStore((state) => state.toggleNotif);
  const installed = usePWAStore((state) => state.isInstalled);
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  return (
    <IconButton
      icon={Bell}
      label="Notifications"
      badge={mounted && !installed ? 1 : undefined}
      onClick={toggle}
      aria-expanded={open}
      aria-haspopup="dialog"
    />
  );
}

// Both responsive headers are mounted. Share one dialog outside their backdrop filters.
export function NotificationPanel() {
  const open = useUIStore((state) => state.notifOpen);
  const close = useUIStore((state) => state.closeNotif);
  const installed = usePWAStore((state) => state.isInstalled);
  const [unread, setUnread] = useState(false);

  if (!open) return null;

  return (
    <FamilyDialog className={styles.panel} labelledBy="notifications-heading" onClose={close}>
      <header className={styles.header}>
        <h2 id="notifications-heading">Notifications</h2>
        <Link href="/settings" onClick={close} className={styles.icon} aria-label="Notification settings" title="Notification settings">
          <Settings size={19} aria-hidden="true" />
        </Link>
        <button type="button" className={styles.icon} aria-label="Close notifications" onClick={close}>
          <X size={20} aria-hidden="true" />
        </button>
      </header>

      <div className={styles.filters} role="group" aria-label="Filter notifications">
        <button type="button" aria-pressed={!unread} onClick={() => setUnread(false)}>All</button>
        <button type="button" aria-pressed={unread} onClick={() => setUnread(true)}>
          Unread
          {!installed && <span className={styles.count}>1</span>}
        </button>
      </div>

      <div className={styles.body}>
        {installed ? (
          <div className={styles.empty}>
            <div className={styles.bellArt} aria-hidden="true" />
            <h3>{unread ? 'No unread notifications' : 'You’re all caught up'}</h3>
            <p>{unread
              ? 'You’ve seen all your latest updates.'
              : 'New updates from your favorite channels will appear here.'}</p>
            <Link href="/videos" onClick={close} className={styles.primary}>
              <Play size={15} fill="currentColor" aria-hidden="true" />
              Explore videos
            </Link>
          </div>
        ) : (
          <InstallNotice onClose={close} />
        )}
      </div>
    </FamilyDialog>
  );
}

function InstallNotice({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { isInstallable, triggerInstall } = usePWAStore();
  const [installing, setInstalling] = useState(false);

  async function install() {
    if (installing) return;
    setInstalling(true);
    const outcome = isInstallable ? await triggerInstall() : 'unavailable';
    if (outcome !== 'accepted') router.push('/download-app');
    onClose();
  }

  return (
    <article className={styles.install}>
      <div>
        <span className={styles.recommendation}>Recommended</span>
        <h3>Get the JruJu TV app</h3>
        <p>Open JruJu TV in one tap from your home screen.</p>
      </div>
      <div className={styles.phoneArt} aria-hidden="true" />
      <div className={styles.actions}>
        <button type="button" className={styles.primary} onClick={install} disabled={installing}>
          <Download size={17} aria-hidden="true" />
          {installing ? 'Installing…' : 'Install app'}
        </button>
        <Link href="/download-app" onClick={onClose} className={styles.details}>
          Learn more <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}
