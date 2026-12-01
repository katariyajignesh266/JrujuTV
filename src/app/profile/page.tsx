'use client';

import { useState, useEffect, useCallback } from 'react';
import Image from 'next/image';
import { ProfileDashboard } from './ProfileDashboard';
import dashboardStyles from './ProfileDashboard.module.css';
import { PageShell } from '@/components/layout/PageShell';
import { useAuthStore } from '@/store/authStore';
import { useUIStore } from '@/store/uiStore';
import { createClient } from '@/lib/supabase/client';
import { ProgressDialog } from '@/components/analytics/ChildProgressView';
import { formatWatchDuration } from '@/lib/formatters';
import { getChannels } from '@/lib/api/channels';
import { FamilyDialog } from '@/components/shared/FamilyDialog';
import { FamilyAvatar } from '@/components/shared/FamilyAvatar';
import childStyles from './FamilyChildren.module.css';
import {
  ArrowRight,
  Shield,
  ChevronRight,
  Plus,
  Trash2,
  X,
  Lock,
  User,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Edit2,
  Check,
  Clock,
  ArrowLeft,
  Eye,
  EyeOff,
} from 'lucide-react';
import styles from './GuestProfile.module.css';

interface ChildRecord {
  id: string;
  parent_id: string;
  username: string;
  display_name: string;
  created_at: string;
}

export default function ProfilePage() {
  const { role, user, session, initialized, logout } = useAuthStore();
  const { openAuthModal } = useUIStore();
  const isGuest = role === 'guest';

  // Modal / panel states
  const [showManageChildren, setShowManageChildren] = useState(false);
  const [showAddChild, setShowAddChild] = useState(false);

  // Child Detail panel (parent → clicking a child card)
  const [detailChild, setDetailChild] = useState<ChildRecord | null>(null);

  // Child's own "Your Progress" panel
  const [showMyProgress, setShowMyProgress] = useState(false);

  // Children state
  const [childrenList, setChildrenList] = useState<ChildRecord[]>([]);
  const [loadingChildren, setLoadingChildren] = useState(true);

  // Today's watch time map: { [child_id]: seconds }
  const [todayMap, setTodayMap] = useState<Record<string, number>>({});
  const [loadingToday, setLoadingToday] = useState(true);

  // Channels count state
  const [channelsCount, setChannelsCount] = useState<number | null>(null);

  // Add child form state
  const [childUsername, setChildUsername] = useState('');
  const [childDisplayName, setChildDisplayName] = useState('');
  const [childPin, setChildPin] = useState('');
  const [showPinText, setShowPinText] = useState(false);
  const [usernameStatus, setUsernameStatus] = useState<
    'idle' | 'checking' | 'available' | 'taken' | 'invalid'
  >('idle');
  const [addChildLoading, setAddChildLoading] = useState(false);
  const [addChildError, setAddChildError] = useState<string | null>(null);

  // Edit child state
  const [editingChildId, setEditingChildId] = useState<string | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editLoading, setEditLoading] = useState(false);

  // Child profile info (for child account self-view)
  const [childInfo, setChildInfo] = useState<{ username?: string; display_name?: string } | null>(null);

  useEffect(() => {
    if (role === 'child' && user?.id) {
      const supabase = createClient();
      supabase
        .from('children')
        .select('username, display_name')
        .eq('id', user.id)
        .maybeSingle()
        .then(({ data }) => {
          if (data) {
            setChildInfo(data);
          }
        });
    }
  }, [role, user?.id]);

  const resolvedChildUsername =
    childInfo?.username ||
    user?.username ||
    (user?.email && user.email.includes('@')
      ? user.email.replace(/@child\.jrujutv\.internal$/i, '').split('@')[0]
      : '') ||
    '';

  const resolvedChildDisplayName =
    childInfo?.display_name ||
    (user?.name && user.name !== 'Child' ? user.name : '') ||
    resolvedChildUsername ||
    'Child';

  // ── Fetch children for parent ─────────────────────────────────────────────
  const fetchChildren = useCallback(async () => {
    if (role !== 'parent' || !session) return;
    setLoadingChildren(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('children')
        .select('*')
        .order('created_at', { ascending: false });

      if (!error && data) {
        setChildrenList(data as ChildRecord[]);
      }
    } catch {
      // Quiet fail if table not yet migrated
    } finally {
      setLoadingChildren(false);
    }
  }, [role, session]);

  // ── Fetch today's watch time for all children in one call ─────────────────
  const fetchTodayWatchTimes = useCallback(async () => {
    if (role !== 'parent' || !session) return;
    setLoadingToday(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/get-children-today-summary`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
            ...(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
              ? { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY }
              : {}),
          },
          body: JSON.stringify({}),
        }
      );
      if (res.ok) {
        const data = await res.json();
        const map: Record<string, number> = {};
        (data.today ?? []).forEach((item: { child_id: string; seconds: number }) => {
          map[item.child_id] = item.seconds;
        });
        setTodayMap(map);
      }
    } catch {
      // Non-critical; badges just show 0m
    } finally {
      setLoadingToday(false);
    }
  }, [role, session]);

  useEffect(() => {
    if (role === 'parent') {
      fetchChildren();
      fetchTodayWatchTimes();
      getChannels().then((data) => setChannelsCount(data.length)).catch(() => {});
    }
  }, [role, fetchChildren, fetchTodayWatchTimes]);

  // ── Username availability check ───────────────────────────────────────────
  useEffect(() => {
    const username = childUsername.trim().toLowerCase();
    if (!showAddChild || !username) {
      setUsernameStatus('idle');
      return;
    }

    const validPattern = /^[a-zA-Z0-9]([a-zA-Z0-9-]{1,18}[a-zA-Z0-9])?$/;
    if (!validPattern.test(username)) {
      setUsernameStatus('invalid');
      return;
    }

    const controller = new AbortController();
    setUsernameStatus('checking');
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(
          `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/check-username-availability`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username }),
            signal: controller.signal,
          }
        );
        const result = response.ok ? await response.json() : null;
        if (!controller.signal.aborted) {
          setUsernameStatus(result ? (result.available ? 'available' : 'taken') : 'idle');
        }
      } catch {
        if (!controller.signal.aborted) setUsernameStatus('idle');
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [childUsername, showAddChild]);

  const closeAddChild = () => {
    setShowAddChild(false);
    setShowPinText(false);
    setChildPin('');
    setAddChildError(null);
  };

  // ── Add child ─────────────────────────────────────────────────────────────
  const handleAddChild = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;

    if (usernameStatus === 'taken' || usernameStatus === 'invalid') return;

    setAddChildLoading(true);
    setAddChildError(null);

    try {
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/create-child-account`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            username: childUsername.trim().toLowerCase(),
            display_name: childDisplayName.trim(),
            password: childPin,
          }),
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || 'Failed to create child account');
      }

      await fetchChildren();
      await fetchTodayWatchTimes();
      setChildUsername('');
      setChildDisplayName('');
      setUsernameStatus('idle');
      closeAddChild();
      setShowManageChildren(true);
    } catch (err) {
      setAddChildError(err instanceof Error ? err.message : 'Error creating account');
    } finally {
      setAddChildLoading(false);
    }
  };

  // ── Delete child ──────────────────────────────────────────────────────────
  const handleDeleteChild = async (id: string, name: string) => {
    if (!window.confirm(`Are you sure you want to remove child account "${name}"?`)) {
      return;
    }
    try {
      const supabase = createClient();
      const { error } = await supabase.from('children').delete().eq('id', id);
      if (!error) {
        setChildrenList((prev) => prev.filter((c) => c.id !== id));
        setTodayMap((prev) => { const m = { ...prev }; delete m[id]; return m; });
      }
    } catch (err) {
      console.error('Failed to remove child:', err);
    }
  };

  // ── Save edited display name ──────────────────────────────────────────────
  const handleSaveEdit = async (id: string) => {
    if (!editDisplayName.trim()) return;
    setEditLoading(true);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('children')
        .update({ display_name: editDisplayName.trim() })
        .eq('id', id);

      if (!error) {
        setChildrenList((prev) =>
          prev.map((c) => (c.id === id ? { ...c, display_name: editDisplayName.trim() } : c))
        );
        setEditingChildId(null);
      }
    } catch (err) {
      console.error('Failed to update child:', err);
    } finally {
      setEditLoading(false);
    }
  };

  // ─────────────────────────────────────────────────────────────────────────
  // GUEST STATE
  // ─────────────────────────────────────────────────────────────────────────
  if (!initialized) {
    return (
      <PageShell className={dashboardStyles.shell}>
        <div className={dashboardStyles.loading} role="status">
          <Loader2 size={18} className="animate-spin" aria-hidden="true" />
          Loading your profile…
        </div>
      </PageShell>
    );
  }
  if (isGuest) {
    return (
      <PageShell className="md:w-auto">
        <div className={styles.stage}>
          <section className={styles.card} aria-labelledby="guest-profile-title">
            <div className={styles.artwork}>
              <Image src="/family-room.webp" alt="" fill priority
                sizes="(min-width: 900px) 740px, (min-width: 540px) 500px, 100vw" />
            </div>
            <div className={styles.copy}>
              <p className={styles.eyebrow}><span aria-hidden="true" />Your profile</p>
              <h1 id="guest-profile-title" className={styles.title}>Your family <em>room.</em></h1>
              <p className={styles.description}>
                Sign in as a parent to choose channels, or as a child to watch them.
              </p>
              <button type="button" className={styles.signIn} onClick={openAuthModal}>
                Sign in <ArrowRight size={18} aria-hidden="true" />
              </button>
            </div>
          </section>
        </div>
      </PageShell>
    );
  }

  // ─────────────────────────────────────────────────────────────────────────
  // MAIN PROFILE
  // ─────────────────────────────────────────────────────────────────────────
  return (
    <PageShell className={dashboardStyles.shell}>
      <div className={dashboardStyles.dashboard}>
        <ProfileDashboard
          isParent={role === 'parent'}
          displayName={role === 'child' ? resolvedChildDisplayName : (user?.name || 'Parent')}
          username={resolvedChildUsername}
          childrenCount={loadingChildren ? null : childrenList.length}
          channelsCount={channelsCount}
          secondsToday={loadingToday ? null : Object.values(todayMap).reduce((sum, seconds) => sum + seconds, 0)}
          onManageChildren={() => setShowManageChildren(true)}
          onCreateChild={() => setShowAddChild(true)}
          onProgress={() => setShowMyProgress(true)}
          onLogout={logout}
        />

        {/* ══════════════════════════════════════════════════════════════════
            MODAL: MANAGE CHILDREN
            ══════════════════════════════════════════════════════════════════ */}
        {showManageChildren && (
          <FamilyDialog labelledBy="manage-children-title" onClose={() => setShowManageChildren(false)}>
            <header className={childStyles.header}>
              <div className={childStyles.headingIcon} aria-hidden="true"><Shield size={21} /></div>
              <div className={childStyles.heading}>
                <h2 id="manage-children-title">Manage Children</h2>
                <p>{loadingChildren ? 'Child profiles' : `${childrenList.length} child ${childrenList.length === 1 ? 'profile' : 'profiles'}`}</p>
              </div>
              <button type="button" aria-label="Close" className={childStyles.iconButton} onClick={() => setShowManageChildren(false)}>
                <X size={18} />
              </button>
            </header>
            <div className={childStyles.body}>
              {loadingChildren ? (
                <div className={childStyles.empty} role="status">
                  <Loader2 size={24} className="animate-spin" /> Loading child accounts…
                </div>
              ) : childrenList.length === 0 ? (
                <div className={childStyles.empty}>
                  <FamilyAvatar name="" />
                  <strong>No child profiles yet</strong>
                  <p>Create a profile so your child can sign in and you can see their watch activity.</p>
                </div>
              ) : (
                <ul className={childStyles.list} aria-label="Child profiles">
                  {childrenList.map((child, index) => (
                    <li key={child.id} className={childStyles.profile}>
                      {editingChildId === child.id ? (
                        <form
                          className={childStyles.editForm}
                          onSubmit={(event) => { event.preventDefault(); handleSaveEdit(child.id); }}
                        >
                          <label htmlFor={`edit-child-${child.id}`}>Display name</label>
                          <div className={childStyles.editRow}>
                            <input
                              id={`edit-child-${child.id}`} className={childStyles.editInput}
                              value={editDisplayName} onChange={(event) => setEditDisplayName(event.target.value)}
                              required maxLength={50} autoFocus
                            />
                            <button type="submit" className={childStyles.save} disabled={editLoading || !editDisplayName.trim()} aria-label="Save name" title="Save name">
                              {editLoading ? <Loader2 size={17} className="animate-spin" /> : <Check size={17} />}
                            </button>
                            <button type="button" className={childStyles.iconButton} aria-label="Cancel edit" title="Cancel edit" disabled={editLoading} onClick={() => setEditingChildId(null)}>
                              <X size={17} />
                            </button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <div className={childStyles.profileRow}>
                            <FamilyAvatar name={child.display_name} index={index} />
                            <div className={childStyles.identity}>
                              <h3>{child.display_name}</h3>
                              <p>@{child.username}</p>
                            </div>
                            <div className={childStyles.actions}>
                              <button
                                type="button" className={childStyles.iconButton} aria-label={`Edit ${child.display_name}`} title="Edit name"
                                onClick={() => { setEditingChildId(child.id); setEditDisplayName(child.display_name); }}
                              >
                                <Edit2 size={16} />
                              </button>
                              <button
                                type="button" className={childStyles.iconButton} aria-label={`Delete ${child.display_name}`} title="Delete account"
                                onClick={() => handleDeleteChild(child.id, child.display_name)}
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          </div>
                          <div className={childStyles.profileFooter}>
                            <span className={childStyles.watch}><Clock size={14} /> {loadingToday ? '…' : formatWatchDuration(todayMap[child.id] ?? 0)} today</span>
                            <button
                              type="button" className={childStyles.activity} aria-label={`View progress for ${child.display_name}`}
                              onClick={() => { setDetailChild(child); setShowManageChildren(false); }}
                            >
                              View activity <ChevronRight size={15} />
                            </button>
                          </div>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {!loadingChildren && (
              <footer className={childStyles.footer}>
                <button type="button" className={childStyles.primary} onClick={() => {
                  setShowManageChildren(false);
                  setShowAddChild(true);
                  setShowPinText(false);
                  setAddChildError(null);
                }}>
                  <Plus size={18} /> {childrenList.length ? 'Add Another Child' : 'Create First Child Account'}
                </button>
              </footer>
            )}
          </FamilyDialog>
        )}

        {showAddChild && (
          <FamilyDialog labelledBy="new-child-title" onClose={() => { if (!addChildLoading) closeAddChild(); }}>
            <header className={childStyles.header}>
              <button type="button" className={childStyles.iconButton} aria-label="Back to Manage Children" disabled={addChildLoading}
                onClick={() => { closeAddChild(); setShowManageChildren(true); }}>
                <ArrowLeft size={18} />
              </button>
              <div className={childStyles.heading}>
                <h2 id="new-child-title">Create Child Account</h2>
              </div>
              <button type="button" className={childStyles.iconButton} aria-label="Close" disabled={addChildLoading} onClick={closeAddChild}>
                <X size={18} />
              </button>
            </header>
            <div className={childStyles.body}>
              <div className={childStyles.preview}>
                <FamilyAvatar name={childDisplayName} />
                <div className={childStyles.previewDetails}>
                  <span>Profile preview</span>
                  <strong>{childDisplayName.trim() || 'Child name'}</strong>
                  <p>@{childUsername.trim() || 'username'}</p>
                </div>
              </div>
              <form id="new-child-form" onSubmit={handleAddChild} className={childStyles.form}>
                <div className={childStyles.field}>
                  <label htmlFor="new-child-name">Display name</label>
                  <div className={childStyles.inputRow}>
                    <User size={17} aria-hidden="true" />
                    <input id="new-child-name" type="text" required maxLength={50} autoComplete="off"
                      value={childDisplayName} onChange={(event) => setChildDisplayName(event.target.value)}
                      placeholder="e.g. Maya" />
                  </div>
                </div>
                <div className={childStyles.field}>
                  <label htmlFor="new-child-username">Username</label>
                  <div className={childStyles.inputRow} data-status={usernameStatus}>
                    <span className={childStyles.at} aria-hidden="true">@</span>
                    <input id="new-child-username" type="text" required maxLength={20} autoCapitalize="none" autoComplete="off" spellCheck={false}
                      value={childUsername} onChange={(event) => setChildUsername(event.target.value)}
                      aria-invalid={usernameStatus === 'invalid' || usernameStatus === 'taken'} aria-describedby="new-child-username-feedback"
                      placeholder="e.g. maya-star" />
                  </div>
                  <p id="new-child-username-feedback" role="status" className={childStyles.feedback} data-status={usernameStatus}>
                    {usernameStatus === 'available' && <><CheckCircle2 size={13} /> Available</>}
                    {usernameStatus === 'taken' && <><AlertCircle size={13} /> This username is already taken.</>}
                    {usernameStatus === 'invalid' && 'Use 3–20 letters, numbers or hyphens. Start and end with a letter or number.'}
                    {usernameStatus === 'checking' && <><Loader2 size={13} className="animate-spin" /> Checking availability…</>}
                  </p>
                </div>
                <div className={childStyles.field}>
                  <label htmlFor="new-child-pin">PIN or password</label>
                  <div className={childStyles.inputRow}>
                    <Lock size={17} aria-hidden="true" />
                    <input id="new-child-pin" type={showPinText ? 'text' : 'password'} required minLength={4} maxLength={20}
                      autoComplete="new-password" value={childPin} onChange={(event) => setChildPin(event.target.value)}
                      placeholder="At least 4 characters" />
                    <button type="button" aria-label={showPinText ? 'Hide PIN' : 'Show PIN'} aria-pressed={showPinText}
                      className={childStyles.reveal} onClick={() => setShowPinText((current) => !current)}>
                      {showPinText ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                </div>
                {addChildError && <p className={childStyles.error} role="alert"><AlertCircle size={16} /> {addChildError}</p>}
              </form>
            </div>
            <footer className={childStyles.footer}>
              <button form="new-child-form" type="submit" className={childStyles.primary}
                disabled={addChildLoading || usernameStatus === 'taken' || usernameStatus === 'invalid'}>
                {addChildLoading
                  ? <><Loader2 size={17} className="animate-spin" /> Creating account…</>
                  : <><Plus size={17} /> Create Child Account</>}
              </button>
            </footer>
          </FamilyDialog>
        )}

        {detailChild && session && (
          <ProgressDialog
            key={detailChild.id}
            childId={detailChild.id}
            accessToken={session.access_token}
            title={detailChild.display_name}
            subtitle={`@${detailChild.username}`}
            avatarIndex={childrenList.findIndex((child) => child.id === detailChild.id)}
            onBack={() => {
              setDetailChild(null);
              setShowManageChildren(true);
            }}
            onClose={() => setDetailChild(null)}
          />
        )}

        {showMyProgress && session && user && (role === 'child' || role === 'parent') && (
          <ProgressDialog
            key={user.id}
            childId={user.id}
            accessToken={session.access_token}
            title="Your Progress"
            subtitle={role === 'child' ? `@${resolvedChildUsername || '…'}` : (user.email || 'Parent · Administrator')}
            onClose={() => setShowMyProgress(false)}
          />
        )}
      </div>
    </PageShell>
  );
}
