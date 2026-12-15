'use client';

import { useState, type ReactNode } from 'react';
import { BadgeCheck, Download, LockKeyhole, QrCode, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { FamilyDialog } from '@/components/shared/FamilyDialog';
import { kidsRelease } from '@/constants/kidsRelease';
import { ROUTES } from '@/constants/nav';
import styles from './Download.module.css';

function InfoDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return (
    <FamilyDialog labelledBy="kids-dialog-title" onClose={close} className={styles.dialog}>
      <div className={styles.content}>
        <header>
          <h2 id="kids-dialog-title">{title}</h2>
          <button type="button" onClick={close} aria-label="Close dialog"><X size={20} /></button>
        </header>
        {children}
      </div>
    </FamilyDialog>
  );
}

export function DownloadActions() {
  const [qrUrl, setQrUrl] = useState('');
  const [requested, setRequested] = useState(false);

  return (
    <>
      <div className={styles.actions}>
        <a
          className={styles.download}
          href="/api/download/kids"
          download={kidsRelease.fileName}
          referrerPolicy="no-referrer"
          onClick={() => setRequested(true)}
        >
          <Download size={21} strokeWidth={2.4} aria-hidden /> Download for Android
        </a>
        <button
          type="button"
          className={styles.qr}
          aria-label="Show QR code"
          title="Open on another phone"
          aria-haspopup="dialog"
          onClick={() => setQrUrl(window.location.origin + ROUTES.kidsDownload)}
        >
          <QrCode size={22} aria-hidden /><span>QR code</span>
        </button>
      </div>
      <p className={styles.file}>
        <BadgeCheck size={17} aria-hidden /> Free <span>·</span> Signed release APK <span>·</span> {kidsRelease.size}
      </p>
      {requested && (
        <p role="status" className={styles.hint}>
          Check Downloads for <strong>{kidsRelease.fileName}</strong>. Open it with a parent and tap <strong>Install</strong>.
          {' '}If the download didn’t start, <a href={kidsRelease.apkUrl} rel="noreferrer">try GitHub directly</a>.
        </p>
      )}
      {qrUrl && (
        <InfoDialog title="Open on the child’s phone" close={() => setQrUrl('')}>
          <p>Scan this code with the Android camera to open the download page and installation guide.</p>
          <QRCodeSVG className={styles.code} value={qrUrl} size={246} level="M" marginSize={4} role="img" title="JrujuTV Kids download page" />
          <p className={styles.url}>{qrUrl}</p>
        </InfoDialog>
      )}
    </>
  );
}

export function PrivacyPolicy() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <LockKeyhole size={16} aria-hidden /> Privacy Policy
      </button>
      {open && (
        <InfoDialog title="JrujuTV Kids privacy policy" close={() => setOpen(false)}>
          <h3>Before linking</h3>
          <p>GitHub hosts the APK. Downloading it does not link a device. A guardian must approve linking in the app and provide a one-time code.</p>
          <h3>What your family shares</h3>
          <p>JrujuTV stores the device name, model, Android version, management status and visible apps. Your parent can see this information and manage rules through Device Control. With usage access enabled, the app also shares daily time spent in each app.</p>
          <h3>Removing your data</h3>
          <p>JrujuTV keeps device settings and app lists until removal. It normally clears daily usage and activity history after about 30 days. A parent can choose <strong>Unlink device</strong> in Device settings, then <strong>Erase device records</strong> once the phone confirms removal.</p>
        </InfoDialog>
      )}
    </>
  );
}
