'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft, ArrowUpRight, Bell, Check, ChevronRight, CircleUserRound, Clock3,
  Loader2, Moon, ShieldCheck, Sun, Trash2, Volume2, X,
} from 'lucide-react';
import { PageShell } from '@/components/layout/PageShell';
import { FamilyDialog } from '@/components/shared/FamilyDialog';
import { PushNotificationSettings } from '@/components/settings/PushNotificationSettings';
import { useTheme } from '@/hooks/useTheme';
import { useAuthStore } from '@/store/authStore';
import styles from '@/components/settings/Settings.module.css';

const themes = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
] as const;

export default function SettingsPage() {
  const { role, deleteAccount } = useAuthStore();
  const { theme, setTheme } = useTheme();
  const router = useRouter();
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleDeleteAccount() {
    if (confirmText !== 'DELETE' || deleteLoading) return;
    setDeleteLoading(true);
    setDeleteError(null);
    try {
      await deleteAccount();
      router.replace('/');
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Failed to delete account');
      setDeleteLoading(false);
    }
  }

  return (
    <PageShell className={styles.shell}>
      <div className={styles.page}>
        <header className={styles.header}>
          <Link href="/profile" className={styles.backLink}><ArrowLeft size={15} /> Profile</Link>
          <h1>Settings</h1>
          <p>Manage your viewing preferences and family safety controls.</p>
        </header>

        <div className={styles.grid}>
          <section className={styles.card} aria-labelledby="appearance-title">
            <h2 className={styles.sectionHeading} id="appearance-title">
              <span className={styles.icon} data-tone="gold"><Sun size={20} /></span> Appearance
            </h2>
            <fieldset className={styles.themes}>
              <legend>Choose a theme for this device.</legend>
              <div className={styles.themeGrid}>
                {themes.map(({ value, label, icon: Icon }) => (
                  <label className={styles.choice} key={value}>
                    <input type="radio" name="theme" value={value} checked={value === theme} onChange={() => setTheme(value)} />
                    <span className={styles.themeTile}>
                      <span className={styles.preview} data-theme={value} aria-hidden="true">
                        <span className={styles.skyDisc} />
                        <span className={styles.farHill} />
                        <span className={styles.nearHill} />
                      </span>
                      <span className={styles.choiceLabel}>
                        <Icon size={15} /><span>{label}</span>
                        <span className={styles.radioIndicator} aria-hidden="true"><Check size={11} strokeWidth={3} /></span>
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </section>

          <section className={styles.card} aria-labelledby="safety-title">
            <h2 className={styles.sectionHeading} id="safety-title">
              <span className={styles.icon} data-tone="sage"><ShieldCheck size={20} /></span> Parental controls
            </h2>
            <div className={styles.row}>
              <div><h3>Approved channels only</h3><p>Children can watch channels approved by a parent.</p></div>
              <span className={styles.active}><Check size={12} /> Active</span>
            </div>
            {role === 'parent' && (
              <Link className={styles.manageRow} href="/settings/manage-channels">
                <div><h3>Manage approved channels</h3><p>Add, hide, or sync channels for your family.</p></div>
                <span className={styles.arrow}><ChevronRight size={18} /></span>
              </Link>
            )}
            <div className={styles.row}>
              <div><h3>Daily screen time limit</h3><p>Notify or pause playback at the daily limit.</p></div>
              <span className={styles.status}>{role === 'parent' ? <><Clock3 size={13} /> 45 min/day</> : 'Set by parent'}</span>
            </div>
          </section>

          {role === 'parent' && (
            <section className={styles.card} aria-labelledby="notifications-title">
              <h2 className={styles.sectionHeading} id="notifications-title">
                <span className={styles.icon}><Bell size={20} /></span> Notifications
              </h2>
              <PushNotificationSettings />
            </section>
          )}

          <section className={styles.card} aria-labelledby="playback-title">
            <h2 className={styles.sectionHeading} id="playback-title">
              <span className={styles.icon} data-tone="plum"><Volume2 size={20} /></span> Audio &amp; video
            </h2>
            <div className={styles.row}>
              <div><h3>Autoplay next video</h3><p>Playback continues with a child-safe recommendation.</p></div>
              <span className={styles.active}><Check size={12} /> Enabled</span>
            </div>
          </section>

          <section className={styles.card} aria-labelledby="account-title">
            <h2 className={styles.sectionHeading} id="account-title">
              <span className={styles.icon}><CircleUserRound size={20} /></span> Account
            </h2>
            <button
              type="button"
              className={styles.deleteRow}
              onClick={() => {
                setConfirmText('');
                setDeleteError(null);
                setShowDeleteModal(true);
              }}
            >
              <span className={styles.rowCopy}>
                <strong>Delete my account</strong>
                <span>Permanently remove your profile{role === 'parent' ? ', linked child accounts,' : ''} and account data.</span>
              </span>
              <span className={styles.arrow}><ArrowUpRight size={17} /></span>
            </button>
          </section>
        </div>
      </div>

      {showDeleteModal && (
        <FamilyDialog labelledBy="delete-title" onClose={() => { if (!deleteLoading) setShowDeleteModal(false); }} className={styles.deleteDialog}>
          <div className={styles.dialogContent}>
            <div className={styles.dialogTop}>
              <span className={styles.icon}><Trash2 size={21} /></span>
              <button type="button" aria-label="Close confirmation" className={styles.close} onClick={() => setShowDeleteModal(false)} disabled={deleteLoading}>
                <X size={20} />
              </button>
            </div>
            <h2 id="delete-title">Delete your account?</h2>
            <p>Your profile, preferences{role === 'parent' ? ', linked child accounts,' : ''} and account data will be permanently deleted. You can sign up again with the same email later.</p>
            <label className={styles.confirmLabel} htmlFor="delete-confirmation">Type <strong>DELETE</strong> to confirm</label>
            <input
              id="delete-confirmation" className={styles.confirmInput} autoComplete="off" spellCheck={false}
              value={confirmText} disabled={deleteLoading} onChange={(event) => setConfirmText(event.target.value.toUpperCase())}
            />
            {deleteError && <p role="alert" className={styles.error}>{deleteError}</p>}
            <div className={styles.dialogActions}>
              <button type="button" className={styles.secondaryButton} onClick={() => setShowDeleteModal(false)} disabled={deleteLoading}>Cancel</button>
              <button type="button" className={styles.primaryButton} onClick={handleDeleteAccount} disabled={confirmText !== 'DELETE' || deleteLoading}>
                {deleteLoading ? <><Loader2 size={16} className="animate-spin" /> Deleting…</> : 'Delete account'}
              </button>
            </div>
          </div>
        </FamilyDialog>
      )}
    </PageShell>
  );
}

