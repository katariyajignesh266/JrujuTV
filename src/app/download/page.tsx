import Image from 'next/image';
import { ArrowUpRight, Cloud, LayoutGrid, ScrollText, ShieldCheck, Timer } from 'lucide-react';
import { PageShell } from '@/components/layout/PageShell';
import { kidsRelease } from '@/constants/kidsRelease';
import { DownloadActions, PrivacyPolicy } from './DownloadActions';
import { SetupGuide } from './SetupGuide';
import styles from './Download.module.css';

export const metadata = {
  title: 'Download JrujuTV Kids for Android · JruJu TV',
  description: 'Get the signed JrujuTV Kids APK and learn how to link a child’s Android device to the family dashboard.',
};

const features = [
  { icon: ShieldCheck, name: 'Parental controls' },
  { icon: LayoutGrid, name: 'Visible apps' },
  { icon: Timer, name: kidsRelease.stable ? 'Screen time' : 'Sync history' },
  { icon: Cloud, name: 'Cloud sync' },
];

export default function DownloadKidsPage() {
  return (
    <PageShell className={styles.shell}>
      <div className={styles.page}>
        <section className={styles.product} aria-labelledby="kids-title">
          <div className={styles.hero}>
            <div className={styles.intro}>
              <p className={styles.eyebrow}><ShieldCheck size={17} aria-hidden /> Device Control</p>
              <h1 id="kids-title">JrujuTV <span>Kids</span></h1>
              <p className={styles.tagline}>Link your existing phone. Keep your apps, accounts and files.</p>
            </div>
            <Image
              className={styles.art}
              src="/kids-family.webp"
              width={1200}
              height={800}
              sizes="(max-width: 680px) 85vw, (max-width: 1200px) 46vw, 550px"
              alt=""
              priority
            />
            <div className={styles.install}>
              <p className={styles.platform}>
                <svg width="21" height="16" viewBox="0 0 24 17" fill="currentColor" aria-hidden="true">
                  <path d="M1 15a11 11 0 0 1 22 0H1Z" />
                  <path d="m7 6-2.7-4.4M17 6l2.7-4.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                  <circle cx="7" cy="10.5" r="1.1" fill="white" />
                  <circle cx="17" cy="10.5" r="1.1" fill="white" />
                </svg>
                {kidsRelease.android} <span>·</span> Version {kidsRelease.version}{!kidsRelease.stable && ' preview'}
              </p>
              <DownloadActions />
            </div>
          </div>
          <ul className={styles.features} aria-label="App features">
            {features.map(({ icon: Icon, name }) => (
              <li key={name}><span><Icon size={22} aria-hidden /></span>{name}</li>
            ))}
          </ul>
        </section>
        <SetupGuide />
        <footer className={styles.footer}>
          <PrivacyPolicy />
          <a href={kidsRelease.notesUrl} target="_blank" rel="noreferrer">
            <ScrollText size={16} aria-hidden /> Release Notes <ArrowUpRight size={14} aria-hidden />
          </a>
        </footer>
      </div>
    </PageShell>
  );
}
