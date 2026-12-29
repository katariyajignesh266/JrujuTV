'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Clock3, History, ListFilter, LockKeyhole, Moon,
  RefreshCw, Settings2, ShieldCheck, Smartphone, Sun, Timer, X } from 'lucide-react';
import { FamilyAvatar } from '@/components/shared/FamilyAvatar';
import { FamilyDialog } from '@/components/shared/FamilyDialog';
import { kidsRelease } from '@/constants/kidsRelease';
import { ROUTES } from '@/constants/nav';
import { createClient } from '@/lib/supabase/client';
import { useAuthStore } from '@/store/authStore';
import { commandLabel, deviceRequest, protection, when, type Child, type Dashboard, type Device, type Policy } from './device-data';
import { PairDevice } from './PairDevice';
import { DeviceHeader, DeviceToolbar, PendingDashboard, Skeleton } from './DeviceShell';
import { ApplicationPanel, ActivityPanel, PolicyPanel, SettingsPanel } from './DevicePanels';
import { websiteReport } from './website-report';
import styles from './DeviceControl.module.css';

// Load the public suffix data only when a parent opens this editor.
const WebsiteRestrictions = lazy(() => import('./WebsiteRestrictions'));

export type Section = 'Manage apps' | 'Website restrictions' | 'Screen time' | 'Study mode' | 'Bedtime mode' | 'JrujuTV only mode' | 'Activity report' | 'Device settings';
const sections = [
  ['Manage apps', ListFilter], ['Website restrictions', ShieldCheck], ['Screen time', Timer],
  ['Study mode', Sun], ['Bedtime mode', Moon], ['JrujuTV only mode', LockKeyhole],
  ['Activity report', History], ['Device settings', Settings2],
] as const;

export function PageUnavailable() {
  const router = useRouter();
  return <div className={styles.empty}><h1>Device Control</h1><p>Your family information could not be loaded.</p><button onClick={() => router.refresh()}>Try again</button></div>;
}

function useRead<T>(read: (signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    try {
      const result = await read(next.signal);
      if (!next.signal.aborted) { setData(result); setError(''); }
    } catch (cause) {
      if (!next.signal.aborted) setError(cause instanceof Error ? cause.message : 'Device information could not be loaded.');
    }
  }, [read]);
  useEffect(() => {
    void refresh();
    return () => controller.current?.abort();
  }, [refresh]);
  return { data, error, refresh };
}

function ReadError({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert" className={styles.notice}>{message} <button onClick={retry}>Try again</button></div>;
}

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return <FamilyDialog labelledBy="device-dialog-title" onClose={close}>
    <div className={styles.modal}>
      <header><h2 id="device-dialog-title">{title}</h2><button aria-label="Close dialog" onClick={close}><X size={20} /></button></header>
      {children}
    </div>
  </FamilyDialog>;
}

type DeviceSelection = { childId: string; deviceId: string };

function readDeviceSelection(key: string): DeviceSelection | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (typeof saved?.childId === 'string' && typeof saved?.deviceId === 'string') {
      return { childId: saved.childId, deviceId: saved.deviceId };
    }
  } catch { /* Storage may be unavailable or contain invalid data. */ }
  return null;
}

export function DeviceControl({ parentId, childrenList }: { parentId: string; childrenList: Child[] }) {
  const { role, user, initialized } = useAuthStore();
  const router = useRouter();
  const authorized = role === 'parent' && user?.id === parentId;
  const selectionKey = `jruju-device-control:${parentId}`;
  const [childId, setChildId] = useState('');
  const [lastDevice, setLastDevice] = useState<DeviceSelection | null>();
  useEffect(() => {
    if (authorized) setLastDevice(readDeviceSelection(selectionKey));
  }, [authorized, selectionKey]);
  const rememberDevice = useCallback((childId: string, deviceId: string) => {
    const selection = { childId, deviceId };
    setLastDevice(selection);
    try { localStorage.setItem(selectionKey, JSON.stringify(selection)); } catch { /* Keep the in-memory choice. */ }
  }, [selectionKey]);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const updateConnection = () => setOffline(!navigator.onLine);
    updateConnection();
    window.addEventListener('online', updateConnection);
    window.addEventListener('offline', updateConnection);
    return () => {
      window.removeEventListener('online', updateConnection);
      window.removeEventListener('offline', updateConnection);
    };
  }, []);
  useEffect(() => {
    if (initialized && !authorized) {
      router.replace(role === 'guest' ? ROUTES.authLogin : role === 'child' ? ROUTES.kidsDownload : ROUTES.profile);
    }
  }, [initialized, authorized, role, router]);
  // Resolve the preference before requesting any child's devices.
  if (!initialized || !authorized || lastDevice === undefined) return <PendingDashboard />;
  const child = childrenList.find(entry => entry.id === (childId || lastDevice?.childId)) ?? childrenList[0];
  return <div className={styles.dashboard}>
    <DeviceHeader>
      {child && <label className={styles.childSelect}>
        <FamilyAvatar name={child.display_name} index={childrenList.indexOf(child)} />
        <span>Child<select value={child.id} onChange={event => setChildId(event.target.value)}>
          {childrenList.map(entry => <option key={entry.id} value={entry.id}>{entry.display_name}</option>)}
        </select></span>
      </label>}
    </DeviceHeader>
    {offline && <p role="status" className={styles.notice}>This browser is offline. Reconnect to refresh device information or save changes.</p>}
    {child ? <ChildDevices key={child.id} child={child} offline={offline}
      initialDeviceId={lastDevice?.childId === child.id ? lastDevice.deviceId : ''} onDeviceOpen={rememberDevice} /> :
      <div className={styles.empty}><Smartphone /><h2>Add a child to get started</h2><p>Each child has their own linked devices and settings.</p><Link href="/profile">Manage children <ArrowRight size={15} /></Link></div>}
  </div>;
}

function ChildDevices({ child, offline, initialDeviceId, onDeviceOpen }: {
  child: Child; offline: boolean; initialDeviceId: string; onDeviceOpen: (childId: string, deviceId: string) => void;
}) {
  const read = useCallback((signal: AbortSignal) =>
    deviceRequest<{ devices: Device[] }>('devices', child.id, null, {}, signal), [child.id]);
  const { data, error, refresh } = useRead(read);
  const [selectedId, setSelectedId] = useState(initialDeviceId);
  const [pairing, setPairing] = useState(false);
  const [revision, setRevision] = useState(0);
  const refreshAll = useCallback(() => {
    void refresh();
    setRevision(value => value + 1);
  }, [refresh]);
  useEffect(() => {
    const client = createClient();
    let pending: ReturnType<typeof setTimeout>;
    let subscribed = false;
    const update = () => {
      if (document.hidden) return;
      clearTimeout(pending);
      pending = setTimeout(refreshAll, 220);
    };
    const channel = client.channel('device-dashboard-' + child.id).on('postgres_changes', {
      event: '*', schema: 'public', table: 'device_control_updates', filter: 'child_id=eq.' + child.id,
    }, update).subscribe(status => {
      subscribed = status === 'SUBSCRIBED';
      if (subscribed) update();
    });
    const visible = () => { if (!document.hidden) update(); };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('online', update);
    // A subscription can stay connected even if an invalidation is missed.
    let minutes = 0;
    const fallback = setInterval(() => {
      minutes++;
      if (!document.hidden && (!subscribed || minutes % 5 === 0)) update();
    }, 60_000);
    return () => {
      clearInterval(fallback); clearTimeout(pending);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('online', update);
      void client.removeChannel(channel);
    };
  }, [child.id, refreshAll]);
  const devices = data?.devices ?? [];
  const device = devices.find(entry => entry.id === selectedId) ?? devices[0];
  const deviceId = device?.id;
  useEffect(() => {
    // Loading, errors and children without devices must not erase the last phone.
    if (deviceId) onDeviceOpen(child.id, deviceId);
  }, [child.id, deviceId, onDeviceOpen]);
  return <>
    <DeviceToolbar onLink={offline ? undefined : () => setPairing(true)}>
      {device ? <select value={device.id} onChange={e => setSelectedId(e.target.value)}>
        {devices.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </select> : <strong>{data ? 'No devices linked' : 'Loading devices…'}</strong>}
    </DeviceToolbar>
    {error && <ReadError message={error} retry={refreshAll} />}
    {!data && !error && <Skeleton />}
    {data && !device && <div className={styles.empty}><Smartphone size={32} /><h2>Link {child.display_name}’s first device</h2>
      <p>Choose Link device and select a protection mode. Keep your phone’s apps, accounts and files.</p><button onClick={refreshAll}>Check for a new device</button></div>}
    {device && <DeviceView key={device.id} childId={child.id} deviceId={device.id} revision={revision} refreshAll={refreshAll} offline={offline} />}
    {pairing && <PairDevice child={child} close={id => { if (id) setSelectedId(id); setPairing(false); refreshAll(); }} />}
  </>;
}

export type Confirm = { title: string; description: string; action: string; body: Record<string, unknown> };
export type ConfirmPolicy = (title: string, description: string, policy: Policy) => void;

function DeviceView({ childId, deviceId, revision, refreshAll, offline }: {
  childId: string; deviceId: string; revision: number; refreshAll: () => void; offline: boolean;
}) {
  const read = useCallback((signal: AbortSignal) =>
    deviceRequest<Dashboard>('dashboard', childId, deviceId, {}, signal), [childId, deviceId]);
  const { data, error, refresh } = useRead(read);
  const lastRevision = useRef(revision);
  useEffect(() => {
    if (revision !== lastRevision.current) { lastRevision.current = revision; void refresh(); }
  }, [refresh, revision]);
  const [section, setSection] = useState<Section>('Manage apps');
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const [savedWebVersion, setSavedWebVersion] = useState<number>();
  const [now, setNow] = useState(Date.now);
  const latest = data?.commands.find(command => command.version === data.device.version);
  const awaitingReceipt = latest && ['pending', 'dispatched', 'applying', 'offline'].includes(latest.status);
  useEffect(() => {
    if (!awaitingReceipt || offline) return;
    // A subscribed Realtime channel can still miss a receipt on reconnect.
    // Re-read only this device, without creating another policy version.
    let attempts = 0;
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
      if (++attempts >= 12) clearInterval(timer);
    }, 5000);
    return () => clearInterval(timer);
  }, [awaitingReceipt, latest?.version, offline, refresh]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  async function mutate(action: string, body: object) {
    if (busy || offline) return;
    setBusy(true); setFailure(''); setMessage('');
    try {
      await deviceRequest(action, childId, deviceId, body);
      if (section === 'Website restrictions' && action === 'policy') setSavedWebVersion(data?.device.version);
      setMessage(action === 'erase' ? 'Unlinked cloud record deleted.' : action === 'rename' ? 'Device nickname saved.' :
        section === 'Website restrictions' && action === 'policy' ? 'Website rules saved. The phone will sync automatically.' :
        'Request saved. Check command history for the device response.');
      refreshAll();
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : 'The update could not be saved.');
      void refresh();
    } finally { setBusy(false); setConfirm(null); }
  }
  if (!data) return error ? <ReadError message={error} retry={refresh} /> : <Skeleton />;
  const { device, policy, apps } = data;
  const confirmPolicy: ConfirmPolicy = (title, description, nextPolicy) => setConfirm({
    title, description, action: 'policy', body: { expected_version: device.version, policy: nextPolicy },
  });
  const active = device.state === 'active';
  const needsSignIn = device.state !== 'revoked' && device.needs_sign_in === true;
  const recent = !needsSignIn && device.last_seen && now - Date.parse(device.last_seen) < 30 * 60_000;
  const lastSeen = when(device.last_seen);
  const { managed, enhanced, paused, currentGate, label } = protection(device);
  const caps = device.capabilities;
  // A successful save invalidates the old version even before the next read returns.
  const webRefreshing = device.version === savedWebVersion;
  const webReport = websiteReport(data, now, offline || Boolean(error), webRefreshing);
  const current = latest;
  const pending = data.requests.filter(r => r.status === 'pending').length;
  const disabled: Partial<Record<Section, string>> = {
    'Screen time': !caps.usage && !Object.keys(policy.limits).length ? 'Allow Usage Access on the phone' : undefined,
    'Study mode': !caps.schedules && !policy.schedules.some(s => s.name === 'Study') ? 'Check notifications in Kids' : undefined,
    'Bedtime mode': !caps.schedules && !policy.schedules.some(s => s.name === 'Bedtime') ? 'Check notifications in Kids' : undefined,
    'JrujuTV only mode': !caps.kiosk && !policy.kiosk ? 'Dedicated mode unavailable on this device' : undefined,
  };
  return <>
    {error && <ReadError message={error} retry={refresh} />}
    <section className={styles.summary} aria-label="Device information">
      <div className={styles.deviceTitle}><span className={styles.largeIcon}><Smartphone size={28} /></span><div><h2>{device.name}</h2>
        <p>{[device.manufacturer, device.model, device.android_version && 'Android ' + device.android_version].filter(Boolean).join(' · ')}</p></div>
        <span className={styles.pill} data-live={Boolean(active && recent)}>{active ? (needsSignIn ? 'Linked · sign-in needed' : recent ? 'Recently connected' : 'Linked · awaiting contact') : device.state}</span></div>
      <dl className={styles.metrics}>
        <div><dt>Protection</dt><dd>{label}</dd></div>
        <div><dt>Visible apps</dt><dd>{device.inventory_at ? apps.length : '—'}</dd></div>
        <div><dt>{managed ? 'Android suspensions' : 'Restriction screens enabled'}</dt>
          <dd>{managed && device.inventory_at ? apps.filter(app => app.suspended === true).length :
            currentGate ? apps.filter(app => app.gated === true).length : '—'}</dd></div>
        <div><dt>Pending requests</dt><dd>{pending}</dd></div>
      </dl>
      <div className={styles.statusLine}><span><Clock3 size={14} /> Last contact {lastSeen}</span>
        {device.app_version && <span>Installed · Kids {device.app_version}</span>}
        {kidsRelease.versionName.localeCompare(device.app_version || '0', 'en', { numeric: true }) > 0 && <Link className={styles.guideLink} href={ROUTES.kidsDownload}>
          Download Kids {kidsRelease.version}
        </Link>}
        <button disabled={!active || busy || offline} onClick={() => mutate('sync', {expected_version: device.version})}><RefreshCw size={15} /> Sync device</button></div>
      {current && <p className={styles.caption} role="status">Version {device.version} · {needsSignIn && awaitingReceipt ? 'Saved · waiting for Kids sign-in' : commandLabel(current.status)}
        {current.reason && ' · ' + current.reason}</p>}
      {active && paused && <p role="alert" className={styles.notice}>Protection reporting paused. Allow parental-control notifications for JrujuTV Kids. Previous Android suspensions may remain in place.</p>}
      {active && enhanced && <p className={styles.caption}>Enhanced Family Protection uses a revocable app screen. Split screen, battery settings and some launches can bypass it.</p>}
      {needsSignIn ? <p role="alert" className={styles.notice}>
        The phone’s Kids session has ended. Open JrujuTV Kids on this phone, tap <strong>Sign in again</strong> and use the same child account. Keep the device linked. Saved changes sync after sign-in.
      </p> : active && !recent && <p className={styles.caption}>Showing the last device report. You can still save supported changes. They will sync automatically when the phone reconnects. If the phone is online, check the sync message in JrujuTV Kids and use Sign in again if needed.</p>}
      {active && pending > 0 && <button className={styles.review} onClick={() => setSection('Activity report')}>Review access requests ({pending}) <ArrowRight size={16} /></button>}
    </section>
    <nav className={styles.sections} aria-label="Device actions">{sections.map(([name, Icon]) => {
      const reason = disabled[name] || (!active && !['Device settings', 'Activity report', 'Manage apps'].includes(name) ? 'Device is being unlinked' : '');
      const showWebStatus = name === 'Website restrictions' && active && Boolean(device.website_state);
      return <button key={name} aria-pressed={section === name} disabled={Boolean(reason)} onClick={() => setSection(name)} title={reason || undefined}
        aria-label={showWebStatus ? name : undefined} aria-describedby={showWebStatus ? 'web-status-summary' : undefined}>
        <Icon size={19} /><span>{name}{reason && <small>{reason}</small>}
          {showWebStatus && <small id="web-status-summary">{webReport.title}</small>}
        </span></button>;
    })}</nav>
    {message && <p className={styles.notice} role="status">{message}</p>}
    {failure && <p className={styles.notice} role="alert">{failure}
      {failure.includes('Sign in again') && <Link className={styles.guideLink} href={ROUTES.authLogin}>Parent sign-in</Link>}</p>}
    <section className={styles.panel} aria-label={section}>
      <h2>{section}</h2>
      {section === 'Manage apps' ? <ApplicationPanel data={data} confirmPolicy={confirmPolicy} request={setConfirm} busy={offline || busy || !active} /> :
        section === 'Activity report' ? <ActivityPanel data={data} request={setConfirm} /> :
        section === 'Device settings' ? <SettingsPanel key={device.name} device={device} request={setConfirm} busy={busy || offline} /> :
        !active ? <p>This device cannot accept new rules.</p> : disabled[section] ? <p>{disabled[section]}</p> :
        section === 'Website restrictions' ? <Suspense fallback={<Skeleton />}>
          <WebsiteRestrictions key={device.version} data={data} report={webReport} busy={busy || offline || webRefreshing} confirmPolicy={confirmPolicy} />
        </Suspense> :
          <PolicyPanel key={section + '-' + device.version} section={section} data={data} confirmPolicy={confirmPolicy} />}
    </section>
    {confirm && <Modal title={confirm.title} close={() => { if (!busy) setConfirm(null); }}>
      <p>{confirm.description}</p><p>Device <strong>{device.name}</strong></p>
      {offline && <p role="status">Reconnect to confirm this change.</p>}<div className={styles.buttons}>
        <button disabled={busy} onClick={() => setConfirm(null)}>Cancel</button>
        <button disabled={busy || offline} className={styles.primary} onClick={() => mutate(confirm.action, confirm.body)}>{busy ? 'Saving…' : 'Confirm'}</button>
      </div></Modal>}
  </>;
}
