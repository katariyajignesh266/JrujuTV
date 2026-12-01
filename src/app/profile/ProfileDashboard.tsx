import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  BarChart2, ChevronRight, Clock, LogOut, Settings, ShieldCheck,
  Star, Tv2, UserPlus, Users, type LucideIcon,
} from 'lucide-react';
import { formatWatchDuration } from '@/lib/formatters';
import styles from './ProfileDashboard.module.css';

type DashboardProps = {
  isParent: boolean;
  displayName: string;
  username: string;
  childrenCount: number | null;
  channelsCount: number | null;
  secondsToday: number | null;
  onManageChildren: () => void;
  onCreateChild: () => void;
  onProgress: () => void;
  onLogout: () => void;
};

export function ProfileDashboard({
  isParent, displayName, username, childrenCount, channelsCount, secondsToday,
  onManageChildren, onCreateChild, onProgress, onLogout,
}: DashboardProps) {
  const initials = displayName.trim().split(/\s+/u).slice(0, 2)
    .map(word => Array.from(word)[0]).join('').toLocaleUpperCase();
  const RoleIcon = isParent ? ShieldCheck : Star;

  return (
    <>
      <section className={styles.pass} aria-labelledby="family-room-heading">
        <div className={styles.cover}>
          <div className={styles.artwork}>
            <Image src="/family-room.webp" alt="" fill priority
              sizes="(min-width: 1100px) 560px, (min-width: 600px) 52vw, 70vw" />
          </div>
          <div className={styles.heroCopy}>
            <p className={styles.kicker}>Your profile</p>
            <h1 id="family-room-heading">Family <em>room.</em></h1>
            <div className={styles.identity}>
              <span className={styles.monogram} aria-hidden="true">{initials}</span>
              <div>
                <p className={styles.name}>{displayName}</p>
                <p className={styles.role}>
                  <RoleIcon size={13} aria-hidden="true" />
                  {isParent ? 'Parent · Administrator' : 'Child account'}
                </p>
              </div>
            </div>
          </div>
        </div>
        {isParent && (
          <div className={styles.stats}>
            <button type="button" onClick={onManageChildren}>
              <Metric icon={Users} value={childrenCount ?? '…'} label="Children" />
            </button>
            <Link href="/settings/manage-channels">
              <Metric icon={Tv2} value={channelsCount ?? '…'} label="Channels" />
            </Link>
            <div>
              <Metric icon={Clock} value={secondsToday === null ? '…' : formatWatchDuration(secondsToday)} label="Watched today" />
            </div>
          </div>
        )}
      </section>

      <div className={styles.sections}>
        {isParent && (
          <section>
            <h2>Family controls</h2>
            <div className={styles.panel}>
              <Action icon={Users} label="Manage Children" description="Profiles and viewing activity"
                onClick={onManageChildren} />
              <Action icon={Tv2} tone="gold" label="Manage Channels" description="Choose what your family can watch"
                href="/settings/manage-channels" />
              <Action icon={UserPlus} tone="plum" label="Add Child Account" description="Create a profile with a PIN"
                onClick={onCreateChild} />
            </div>
          </section>
        )}
        <section>
          <h2>Your account</h2>
          <div className={styles.panel}>
            {!isParent && (
              <dl className={styles.childDetails}>
                <div><dt>Username</dt><dd>@{username || '…'}</dd></div>
                <div><dt>Safe mode</dt><dd><ShieldCheck size={15} aria-hidden="true" /> Active</dd></div>
              </dl>
            )}
            <Action icon={BarChart2} tone="sage" label="Your Progress" description="Watch time and daily activity"
              onClick={onProgress} />
            <Action icon={Settings} tone="plum" label="Settings" description="Appearance and viewing preferences"
              href="/settings" />
          </div>
          <button className={styles.logout} type="button" onClick={onLogout}>
            <LogOut size={16} aria-hidden="true" /> Log Out
          </button>
        </section>
      </div>
    </>
  );
}

function Metric({ icon: Icon, value, label }: { icon: LucideIcon; value: ReactNode; label: string }) {
  return (
    <>
      <span className={styles.metricValue}><Icon size={17} aria-hidden="true" />{value}</span>
      <span className={styles.metricLabel}>{label}</span>
    </>
  );
}

type ActionProps = {
  icon: LucideIcon;
  tone?: 'gold' | 'plum' | 'sage';
  label: string;
  description: string;
} & ({ href: string; onClick?: never } | { href?: never; onClick: () => void });

function Action({ icon: Icon, tone, label, description, href, onClick }: ActionProps) {
  const content = (
    <>
      <span className={styles.actionIcon} data-tone={tone}><Icon size={20} strokeWidth={1.7} aria-hidden="true" /></span>
      <span className={styles.actionCopy}><strong>{label}</strong><span>{description}</span></span>
      <ChevronRight size={16} className={styles.chevron} aria-hidden="true" />
    </>
  );
  return href
    ? <Link className={styles.action} href={href}>{content}</Link>
    : <button className={styles.action} type="button" onClick={onClick}>{content}</button>;
}
