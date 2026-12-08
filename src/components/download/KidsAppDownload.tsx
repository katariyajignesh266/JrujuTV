'use client';

import Link from 'next/link';
import {
  ArrowDownToLine,
  ArrowRight,
  CheckCircle2,
  Cloud,
  ExternalLink,
  LockKeyhole,
  PanelsTopLeft,
  Play,
  ShieldCheck,
  Smartphone,
  Timer,
} from 'lucide-react';
import { KIDS_APP_VERSION } from '@/constants/kids-app';
import styles from './KidsAppDownload.module.css';

const features = [
  { icon: ShieldCheck, title: 'Parental controls', detail: 'Family-approved device policies' },
  { icon: PanelsTopLeft, title: 'App management', detail: 'See eligible apps on this device' },
  { icon: Timer, title: 'Screen time', detail: 'Optional usage and daily limits' },
  { icon: Cloud, title: 'Cloud synchronization', detail: 'Sync device status with your parent' },
];

const installSteps = [
  {
    title: 'Download the APK',
    detail: 'Tap Download for Android. If your browser asks, confirm that you want to download JrujuTV-Kids.apk.',
  },
  {
    title: 'Install on Android',
    detail: 'Open the completed download. If Android asks, allow this browser to install apps, return to the installer, and tap Install.',
  },
  {
    title: 'Sign in as the child',
    detail: 'Open JrujuTV Kids and sign in with the child username and password created by the parent.',
  },
  {
    title: 'Link this device',
    detail: 'Ask the parent for a one-time pairing code. Enter it in Device Control, copy it, then choose “Paste copied code” in the Android app.',
  },
];

export function KidsAppDownload({
  setupHref = '/auth/login?role=child',
  embedded = false,
}: {
  setupHref?: string;
  embedded?: boolean;
}) {
  const HeroTitle = embedded ? 'h2' : 'h1';

  return (
    <div className={`${styles.page} ${embedded ? styles.embedded : ''}`}>
      <article className={styles.card} aria-labelledby="kids-app-title">
        <header className={styles.brandbar}>
          <Link href="/" className={styles.brand} aria-label="JrujuTV home">
            <span className={styles.brandMark}><Play size={21} fill="currentColor" strokeWidth={2.5} /></span>
            <span>JrujuTV</span>
          </Link>
          <span className={styles.releaseTag}><CheckCircle2 size={14} /> Official Android release</span>
        </header>

        <div className={styles.content}>
          <section className={styles.hero}>
            <div className={styles.appMark} aria-hidden="true"><ShieldCheck size={36} strokeWidth={1.8} /></div>
            <p className={styles.eyebrow}>A companion app for your child&apos;s Android device</p>
            <HeroTitle id="kids-app-title">JrujuTV Kids</HeroTitle>
            <p className={styles.subtitle}>A safer digital experience for your family.</p>
            <div className={styles.appMeta}>
              <span><Smartphone size={17} /> Android 9+</span>
              <span className={styles.metaDot} aria-hidden="true" />
              <span>Version {KIDS_APP_VERSION}</span>
            </div>
          </section>

          <a className={styles.downloadButton} href="/api/download/kids">
            <span className={styles.downloadLabel}>
              <span className={styles.downloadTitle}><ArrowDownToLine size={21} /> Download for Android</span>
              <span className={styles.downloadSubline}>Free <span aria-hidden="true">·</span> Signed release APK <span aria-hidden="true">·</span> 8.1 MB</span>
            </span>
            <ArrowRight className={styles.downloadArrow} size={19} aria-hidden="true" />
          </a>
          <p className={styles.downloadHelp}>The Android installer will ask you to confirm installation on the phone.</p>

          <ul className={styles.featureGrid} aria-label="JrujuTV Kids features">
            {features.map(({ icon: Icon, title, detail }) => (
              <li className={styles.feature} key={title}>
                <span className={styles.featureIcon}><Icon size={19} strokeWidth={1.8} aria-hidden="true" /></span>
                <span><strong>{title}</strong><small>{detail}</small></span>
              </li>
            ))}
          </ul>

          <section className={styles.guide} id="installation-guide" aria-labelledby="installation-title">
            <div className={styles.sectionHeading}>
              <span className={styles.sectionEyebrow}>INSTALLATION GUIDE</span>
              <h2 id="installation-title">Set up in a few simple steps</h2>
              <p>Keep the child&apos;s Android phone nearby. You can install the app before the parent creates a pairing code.</p>
            </div>
            <ol className={styles.steps}>
              {installSteps.map((step, index) => (
                <li className={styles.step} key={step.title}>
                  <span className={styles.stepNumber}>{String(index + 1).padStart(2, '0')}</span>
                  <span><strong>{step.title}</strong><small>{step.detail}</small></span>
                </li>
              ))}
            </ol>
            <a className={styles.setupLink} href={setupHref}>
              Continue to child setup <ArrowRight size={17} />
            </a>
          </section>

          <aside className={styles.setupNote}>
            <LockKeyhole size={18} aria-hidden="true" />
            <p><strong>Device capabilities depend on Android setup.</strong> App suspension and Chrome rules require a compatible phone set up by the parent as a dedicated device. Usage access is optional and only needed for usage reports or daily limits.</p>
          </aside>

          <section className={styles.infoSection} id="privacy-policy" aria-labelledby="privacy-title">
            <h2 id="privacy-title">Privacy Policy</h2>
            <p>The companion syncs device status and eligible app names with the linked parent account. Usage access stays optional and is enabled in Android settings by the family. The app does not capture screen content or inspect HTTPS traffic.</p>
            <p>Parents can unlink a device from Device Control. Usage totals, event history, resolved requests, and superseded commands are pruned after about 30 days; current device and policy records remain until the device is removed.</p>
          </section>

          <section className={styles.releaseNotes} id="release-notes" aria-labelledby="release-title">
            <span className={styles.sectionEyebrow}>RELEASE NOTES · {KIDS_APP_VERSION}</span>
            <h2 id="release-title">JrujuTV Kids for Android</h2>
            <p>Initial signed release with child sign-in, one-time device pairing, policy synchronization, app inventory, and optional usage reporting.</p>
          </section>
        </div>

        <footer className={styles.footer}>
          <a href="#installation-guide">Installation Guide</a>
          <a href="#privacy-policy">Privacy Policy</a>
          <a href="#release-notes">Release Notes</a>
          <a href="https://github.com/katariyajignesh266/JrujuTV/releases/tag/v1.0.0" target="_blank" rel="noreferrer">
            View signed release <ExternalLink size={13} />
          </a>
        </footer>
      </article>
    </div>
  );
}
