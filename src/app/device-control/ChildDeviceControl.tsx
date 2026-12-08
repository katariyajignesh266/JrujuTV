'use client';

import { useState } from 'react';
import { Check, Copy, Info, ShieldCheck, Smartphone } from 'lucide-react';
import { KidsAppDownload } from '@/components/download/KidsAppDownload';
import styles from './DeviceControl.module.css';

export function ChildDeviceControl({ childName }: { childName: string }) {
  const [code, setCode] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const validCode = /^[a-f\d]{12}$/i.test(code.trim());

  async function copyCode() {
    setError('');
    setMessage('');
    if (!validCode) {
      setError('Enter the 12-character code your parent generated.');
      return;
    }
    if (!acknowledged) {
      setError('Confirm that you understand what linking this device means.');
      return;
    }
    try {
      await navigator.clipboard.writeText(code.trim().toUpperCase());
      setCopied(true);
      setMessage('Code copied. Open JrujuTV Kids on this Android phone and tap “Paste copied code”.');
    } catch {
      setCopied(false);
      setError('Clipboard access was blocked. You can still enter the visible code in JrujuTV Kids.');
    }
  }

  function openCompanion() {
    if (!copied) {
      setError('Copy the code first, then open JrujuTV Kids.');
      return;
    }
    if (!/Android/i.test(navigator.userAgent)) {
      setError('Open this page on the Android phone that has JrujuTV Kids installed.');
      return;
    }
    window.location.assign('jrujutvkids://pair');
  }

  return (
    <div className={styles.dashboard}>
      <header className={styles.hero}>
        <div className={styles.heroIcon}><ShieldCheck size={30} strokeWidth={1.7} /></div>
        <h1>Device Control</h1>
        <span className={styles.pill}>Child companion setup</span>
      </header>

      <KidsAppDownload setupHref="#pairing-code" embedded />

      <section className={styles.panel} id="pairing-code" aria-labelledby="child-device-title">
        <div className={styles.deviceTitle}>
          <div className={styles.largeIcon}><Smartphone size={24} /></div>
          <div>
            <h2 id="child-device-title">Link this phone, {childName}</h2>
            <p>Your parent creates a short-lived code. Enter it here to prepare the secure handoff to JrujuTV Kids.</p>
          </div>
        </div>

        <label className={styles.field} htmlFor="parent-pairing-code">
          Parent’s one-time pairing code
          <input
            id="parent-pairing-code"
            type="text"
            value={code}
            onChange={event => { setCode(event.target.value); setCopied(false); setMessage(''); setError(''); }}
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            inputMode="text"
            maxLength={12}
            pattern="[A-Fa-f0-9]{12}"
            aria-describedby="pairing-code-help"
            placeholder="12-character code"
          />
        </label>
        <p id="pairing-code-help">The code expires after 10 minutes and can be used once. Ask your parent to generate a new one if it has expired.</p>

        <label className={styles.check}>
          <input type="checkbox" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} />
          I understand my parent asked to link this phone and may see eligible app names and optional usage that I enable.
        </label>

        {error && <p role="alert" className={styles.notice}>{error}</p>}
        {message && <p role="status" className={styles.notice}><Check size={17} /> {message}</p>}

        <div className={styles.buttons}>
          <button className={styles.primary} type="button" disabled={!validCode || !acknowledged} onClick={() => void copyCode()}>
            {copied ? <Check size={17} /> : <Copy size={17} />}
            {copied ? 'Code copied' : 'Copy code for JrujuTV Kids'}
          </button>
          {copied && <button type="button" onClick={openCompanion}><Smartphone size={17} /> Open JrujuTV Kids</button>}
        </div>
      </section>

      <section className={styles.panel} aria-labelledby="android-permissions-title">
        <h2 id="android-permissions-title">Finish setup in the Android app</h2>
        <p><Info size={16} /> This website cannot grant Android permissions or enforce app restrictions. JrujuTV Kids checks the code after you sign in with your child account.</p>
        <ul className={styles.list}>
          <li>Allow the visible parental-control notification so the app can sync with your parent.</li>
          <li>Usage access is optional; enable it only if your family wants usage reports or daily limits.</li>
          <li>App suspension and Chrome rules require the phone to be provisioned as a dedicated Device Owner device. Ask your parent to finish that setup if the app reports limited protection.</li>
        </ul>
        <p>If JrujuTV Kids is already linked, open it and choose <strong>Sync device</strong>. Do not request another code unless your parent asks you to relink.</p>
      </section>
    </div>
  );
}
