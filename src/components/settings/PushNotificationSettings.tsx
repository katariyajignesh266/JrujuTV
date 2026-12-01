'use client';

import { BellOff, BellRing, Check, Info, Loader2, Smartphone } from 'lucide-react';
import { usePushNotifications } from '@/hooks/usePushNotifications';
import styles from './Settings.module.css';

export function PushNotificationSettings() {
  const { permissionState, subscribing, unsubscribing, error, subscribe, unsubscribe } = usePushNotifications();

  if (permissionState === 'loading') {
    return <p role="status" className={styles.notice}><Loader2 size={17} className="animate-spin" /> Checking notification status…</p>;
  }

  if (permissionState === 'unsupported') {
    return (
      <div className={styles.notice}>
        <Info size={18} />
        <p>This browser doesn’t support push notifications. Try Chrome or Edge on desktop, or Chrome on Android.</p>
      </div>
    );
  }

  if (permissionState === 'ios-needs-install') {
    return (
      <div className={styles.notice}>
        <Smartphone size={18} />
        <div><h3>Install JruJu TV to enable alerts</h3>
          <p>In Safari, tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>. Open the app from your home screen to enable notifications here.</p>
        </div>
      </div>
    );
  }

  if (permissionState === 'denied') {
    return (
      <div className={styles.notice}>
        <BellOff size={18} />
        <div><h3>Notifications are blocked</h3>
          <p>Allow notifications for JruJu TV in your browser or device settings, then return here to enable them.</p>
        </div>
      </div>
    );
  }

  const subscribed = permissionState === 'subscribed';
  return (
    <div className={styles.push}>
      <div className={styles.row}>
        <div><h3>Child activity alerts</h3>
          <p>Get a notification on this device when a child opens JruJu TV, even when the app is closed.</p>
        </div>
        {subscribed && <span className={styles.active}><Check size={12} /> On</span>}
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {subscribed ? (
        <button type="button" onClick={unsubscribe} disabled={unsubscribing} className={styles.secondaryButton}>
          {unsubscribing ? <><Loader2 size={15} className="animate-spin" /> Disabling…</> : <><BellOff size={15} /> Disable notifications</>}
        </button>
      ) : (
        <>
          <button type="button" onClick={subscribe} disabled={subscribing} className={styles.primaryButton}>
            {subscribing ? <><Loader2 size={15} className="animate-spin" /> Enabling…</> : <><BellRing size={15} /> Enable notifications</>}
          </button>
          <p className={styles.hint}>Choose <strong>Allow</strong> if your browser asks for permission.</p>
        </>
      )}
    </div>
  );
}

