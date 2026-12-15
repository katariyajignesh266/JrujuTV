'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Check, Clock3, Copy, History, ListFilter, LockKeyhole, Moon,
  Plus, RefreshCw, Settings2, ShieldCheck, Smartphone, Sun, Timer, X } from 'lucide-react';
import { FamilyAvatar } from '@/components/shared/FamilyAvatar';
import { FamilyDialog } from '@/components/shared/FamilyDialog';
import { ROUTES } from '@/constants/nav';
import { createClient } from '@/lib/supabase/client';
import { useAuthStore } from '@/store/authStore';
import { deviceRequest, when, type Child, type Dashboard, type Device, type Policy } from './device-data';
import { ApplicationPanel, ActivityPanel, PolicyPanel } from './DevicePanels';
import styles from './DeviceControl.module.css';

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

function Skeleton() {
  return <div className={styles.skeleton} aria-label="Loading device information" role="status"><span /><span /></div>;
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

export function DeviceControl({ parentId, childrenList }: { parentId: string; childrenList: Child[] }) {
  const { role, user, initialized } = useAuthStore();
  const router = useRouter();
  const [childId, setChildId] = useState(childrenList[0]?.id ?? '');
  const child = childrenList.find(entry => entry.id === childId);
  const authorized = role === 'parent' && user?.id === parentId;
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
  if (!initialized || !authorized) return <Skeleton />;
  return <div className={styles.dashboard}>
    <header className={styles.hero}>
      <div className={styles.heroIcon}><ShieldCheck size={32} strokeWidth={1.6} /></div>
      <h1>Device Control</h1>
      {child && <label className={styles.childSelect}>
        <FamilyAvatar name={child.display_name} index={childrenList.indexOf(child)} />
        <span>Child<select value={childId} onChange={event => setChildId(event.target.value)}>
          {childrenList.map(entry => <option key={entry.id} value={entry.id}>{entry.display_name}</option>)}
        </select></span>
      </label>}
    </header>
    {offline && <p role="status" className={styles.notice}>This browser is offline. Reconnect to refresh device information or save changes.</p>}
    {child ? <ChildDevices key={child.id} child={child} offline={offline} /> :
      <div className={styles.empty}><Smartphone /><h2>Add a child to get started</h2><p>Each child has their own linked devices and settings.</p><Link href="/profile">Manage children <ArrowRight size={15} /></Link></div>}
  </div>;
}

function ChildDevices({ child, offline }: { child: Child; offline: boolean }) {
  const read = useCallback((signal: AbortSignal) =>
    deviceRequest<{ devices: Device[] }>('devices', child.id, null, {}, signal), [child.id]);
  const { data, error, refresh } = useRead(read);
  const [selectedId, setSelectedId] = useState('');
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
    let dirty = false;
    const update = () => {
      dirty = true;
      if (document.hidden) return;
      clearTimeout(pending);
      pending = setTimeout(() => { dirty = false; refreshAll(); }, 220);
    };
    const channel = client.channel('device-dashboard-' + child.id).on('postgres_changes', {
      event: '*', schema: 'public', table: 'device_control_updates', filter: 'child_id=eq.' + child.id,
    }, update).subscribe(status => {
      subscribed = status === 'SUBSCRIBED';
      if (subscribed) update();
    });
    const visible = () => { if (!document.hidden && (dirty || !subscribed)) update(); };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('online', update);
    const fallback = setInterval(() => { if (!subscribed && !document.hidden) update(); }, 60_000);
    return () => {
      clearInterval(fallback); clearTimeout(pending);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('online', update);
      void client.removeChannel(channel);
    };
  }, [child.id, refreshAll]);
  const devices = data?.devices ?? [];
  const device = devices.find(entry => entry.id === selectedId) ?? devices[0];
  return <>
    <div className={styles.toolbar}>
      <div className={styles.deviceSelect}><Smartphone size={24} /><label>Linked device
        {device ? <select value={device.id} onChange={e => setSelectedId(e.target.value)}>
          {devices.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select> : <strong>{data ? 'No devices linked' : 'Loading devices…'}</strong>}
      </label></div>
      <button className={styles.primary} disabled={offline} onClick={() => setPairing(true)}><Plus size={17} /> Link device</button>
    </div>
    {error && <ReadError message={error} retry={refreshAll} />}
    {!data && !error && <Skeleton />}
    {data && !device && <div className={styles.empty}><Smartphone size={32} /><h2>Link {child.display_name}’s first device</h2>
      <p>Open JrujuTV Kids on the Android device and sign in as {child.display_name}. Use a pairing code to connect it here.</p><button onClick={refreshAll}>Check for a new device</button></div>}
    {device && <DeviceView key={device.id} childId={child.id} deviceId={device.id} revision={revision} refreshAll={refreshAll} offline={offline} />}
    {pairing && <PairDevice child={child} close={() => { setPairing(false); refreshAll(); }} />}
  </>;
}

function PairDevice({ child, close }: { child: Child; close: () => void }) {
  const [consent, setConsent] = useState(false);
  const [pair, setPair] = useState<{ code: string; expires_at: string; recovery_code: string } | null>(null);
  const [savedRecovery, setSavedRecovery] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!pair) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pair]);
  async function submit(cancel = false) {
    if (busy || !consent) return;
    setBusy(true); setError('');
    try {
      if (cancel) { await deviceRequest('cancel_pair', child.id, null); close(); }
      else setPair(await deviceRequest('pair', child.id, null));
      setNow(Date.now()); setCopied(false); setSavedRecovery(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Pairing request failed.'); }
    finally { setBusy(false); }
  }
  const seconds = pair ? Math.max(0, Math.ceil((Date.parse(pair.expires_at) - now) / 1000)) : 0;
  return <Modal title={'Link a device for ' + child.display_name} close={close}>
    <p>Sign in as {child.display_name} in JrujuTV Kids. The device shares its management status, visible app inventory and, with usage access, usage totals. Unlink the device in Device settings to recover it and erase its records.</p>
    {!pair && <label className={styles.check}><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /> I am an authorized guardian and consent to manage this device.</label>}
    {pair && <><p>Save this guardian recovery code privately. You can use it in JrujuTV Kids to restore access offline.</p>
      <div className={styles.code}><strong>{pair.recovery_code.match(/.{1,4}/g)?.join('-')}</strong></div>
      <label className={styles.check}><input type="checkbox" checked={savedRecovery} onChange={e => setSavedRecovery(e.target.checked)} /> I have saved the guardian recovery code.</label></>}
    {pair && seconds > 0 && savedRecovery && <><p>Enter this one-time pairing code on the child’s Android device.</p>
      <div className={styles.code}><strong>{pair.code}</strong><button aria-label="Copy pairing code" onClick={async () => {
        try { await navigator.clipboard.writeText(pair.code); setCopied(true); } catch { setError('Select the code above and copy it manually.'); }
      }}>{copied ? <Check size={18} /> : <Copy size={18} />}</button></div>
      <small>Expires in {Math.floor(seconds / 60)}m {seconds % 60}s</small></>}
    {pair && !seconds && <p role="status">This pairing code has expired.</p>}
    {error && <p role="alert">{error}</p>}
    <div className={styles.buttons}>
      {pair && seconds > 0 ? <button disabled={busy} onClick={() => submit(true)}>Revoke code</button> :
        <button className={styles.primary} disabled={!consent || busy} onClick={() => submit()}>Generate pairing code</button>}
      <button onClick={close}>Close</button>
    </div>
  </Modal>;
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
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  async function mutate(action: string, body: object) {
    if (busy || offline) return;
    setBusy(true); setFailure(''); setMessage('');
    try {
      await deviceRequest(action, childId, deviceId, body);
      setMessage(action === 'erase' ? 'Device records erased.' : 'Request saved. Check command history for the device response.');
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
  const recent = device.last_seen && now - Date.parse(device.last_seen) < 30 * 60_000;
  const lastSeen = when(device.last_seen);
  const disabled: Partial<Record<Section, string>> = {
    'Website restrictions': !device.capabilities.web ? 'Domain filtering unavailable on this device' : undefined,
    'Screen time': !device.capabilities.usage || !device.capabilities.suspend ? 'Requires usage access and device management' : undefined,
    'Study mode': !device.capabilities.schedules ? 'Requires managed-device schedules' : undefined,
    'Bedtime mode': !device.capabilities.schedules ? 'Requires managed-device schedules' : undefined,
    'JrujuTV only mode': !device.capabilities.kiosk ? 'Dedicated mode unavailable on this device' : undefined,
  };
  return <>
    {error && <ReadError message={error} retry={refresh} />}
    <section className={styles.summary} aria-label="Device information">
      <div className={styles.deviceTitle}><span className={styles.largeIcon}><Smartphone size={28} /></span><div><h2>{device.name}</h2>
        <p>{[device.manufacturer, device.model, device.android_version && 'Android ' + device.android_version].filter(Boolean).join(' · ')}</p></div>
        <span className={styles.pill} data-live={Boolean(active && recent)}>{active ? (recent ? 'Recently connected' : 'Offline / last known') : device.state}</span></div>
      <dl className={styles.metrics}>
        <div><dt>Protection</dt><dd>{device.capabilities.suspend && active ? 'Managed' : 'Limited'}</dd></div>
        <div><dt>Visible apps</dt><dd>{device.inventory_at ? apps.length : '—'}</dd></div>
        <div><dt>Confirmed blocked</dt><dd>{device.inventory_at ? apps.filter(app => app.suspended === true).length : '—'}</dd></div>
        <div><dt>Confirmed allowed</dt><dd>{device.inventory_at ? apps.filter(app => app.suspended === false).length : '—'}</dd></div>
      </dl>
      <div className={styles.statusLine}><span><Clock3 size={14} /> Last sync {lastSeen}</span><span>{device.management_mode.replaceAll('_', ' ')}</span>
        <button disabled={!active || busy || offline} onClick={() => mutate('sync', {expected_version: device.version})}><RefreshCw size={15} /> Sync device</button></div>
    </section>
    <nav className={styles.sections} aria-label="Device actions">{sections.map(([name, Icon]) => {
      const reason = disabled[name] || (!active && !['Device settings', 'Activity report', 'Manage apps'].includes(name) ? 'Device is being unlinked' : '');
      return <button key={name} aria-pressed={section === name} disabled={Boolean(reason)} onClick={() => setSection(name)} title={reason || undefined}>
        <Icon size={19} /><span>{name}{reason && <small>{reason}</small>}</span></button>;
    })}</nav>
    {message && <p className={styles.notice} role="status">{message}</p>}
    {failure && <p className={styles.notice} role="alert">{failure}</p>}
    <section className={styles.panel} aria-label={section}>
      <h2>{section}</h2>
      {section === 'Manage apps' ? <ApplicationPanel data={data} confirmPolicy={confirmPolicy} request={setConfirm} busy={offline || busy || !active} /> :
        section === 'Activity report' ? <ActivityPanel data={data} request={setConfirm} /> :
        section === 'Device settings' ? <>
          <p>Device management is {device.management_mode.replaceAll('_', ' ')}. Last device contact was {lastSeen}.</p>
          {active && <><p>Unlinking requests removal of JrujuTV restrictions. Keep the device connected until it confirms recovery. Offline, use the guardian recovery code in JrujuTV Kids.</p>
            <button onClick={() => setConfirm({title:'Unlink ' + device.name + '?',description:'The companion must restore apps and acknowledge removal before device records can be erased.',action:'unlink',body:{expected_version:device.version}})}>Unlink device</button></>}
          {device.state === 'unlinking' && <p>Waiting for the device to confirm removal of its restrictions. Open JrujuTV Kids and sync, or use local recovery on the device.</p>}
          {device.state === 'revoked' && <button onClick={() => setConfirm({title:'Erase device records?',description:'This permanently removes the device inventory, policies, commands and usage history.',action:'erase',body:{}})}>Erase device records</button>}
        </> : disabled[section] ? <p>{disabled[section]}</p> :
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
