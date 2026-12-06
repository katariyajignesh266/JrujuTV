'use client';

import { useMemo, useState } from 'react';
import { AppWindow, Search, ShieldCheck } from 'lucide-react';
import type { Confirm, ConfirmPolicy, Section } from './DeviceControl';
import { duration, when, type Dashboard, type Schedule } from './device-data';
import styles from './DeviceControl.module.css';

type PanelProps = { data: Dashboard; confirmPolicy: ConfirmPolicy };
const filters = ['All', 'Allowed', 'Blocked', 'Restricted', 'System apps'] as const;
const printed = (label: string) => label.replaceAll('_', ' ');

export function ApplicationPanel({ data, confirmPolicy, request, busy }: PanelProps & { busy: boolean; request: (confirmation: Confirm) => void }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<(typeof filters)[number]>('All');
  const [sort, setSort] = useState('name');
  const [selected, setSelected] = useState<string[]>([]);
  const [limit, setLimit] = useState(40);
  const [grantMinutes, setGrantMinutes] = useState('15');
  const { apps, device, policy } = data;
  const canChange = !busy && device.capabilities.suspend;
  const blocked = useMemo(() => new Set(policy.blocked), [policy.blocked]);
  const restricted = useMemo(() => new Set([
    ...Object.keys(policy.limits),
    ...policy.schedules.filter(item => item.enabled).flatMap(item => item.packages),
  ]), [policy.limits, policy.schedules]);
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return apps.filter(app => {
      if (!app.label.toLowerCase().includes(term) && !app.package_name.toLowerCase().includes(term)) return false;
      switch (filter) {
        case 'Allowed': return app.suspended === false;
        case 'Blocked': return app.suspended === true;
        case 'Restricted': return restricted.has(app.package_name) || blocked.has(app.package_name);
        case 'System apps': return app.system;
        default: return true;
      }
    }).sort((a, b) => {
      if (sort === 'usage') return (b.usage_seconds ?? -1) - (a.usage_seconds ?? -1) || a.label.localeCompare(b.label);
      if (sort === 'updated') return Date.parse(b.updated_at) - Date.parse(a.updated_at);
      return a.label.localeCompare(b.label);
    });
  }, [apps, blocked, filter, query, restricted, sort]);
  function change(packages: string[], block: boolean) {
    const next = new Set(blocked);
    packages.forEach(pkg => block ? next.add(pkg) : next.delete(pkg));
    const label = packages.length === 1 ? apps.find(app => app.package_name === packages[0])?.label : packages.length + ' apps';
    const title = (block ? 'Block ' : 'Allow ') + label + '?';
    confirmPolicy(title, block ? 'Android will attempt to suspend these apps on this device.' :
      'Remove the manual block. Screen time limits and active schedules still apply.', { ...policy, blocked: [...next].sort() });
  }
  const visibleSelected = visible.filter(app => selected.includes(app.package_name) && app.blockable).map(app => app.package_name);
  return <>
    {!device.capabilities.suspend && <p className={styles.notice}>App blocking requires authorized Device Owner management on this device.</p>}
    <div className={styles.filters}>
      <label className={styles.search}><Search size={16} /><input aria-label="Search installed apps" type="search" placeholder="Search name or package" value={query} onChange={e => { setQuery(e.target.value); setLimit(40); }} /></label>
      <label>Filter<select value={filter} onChange={e => { setFilter(e.target.value as typeof filter); setLimit(40); }}>
        {filters.map(value => <option key={value}>{value}</option>)}</select></label>
      <label>Sort<select value={sort} onChange={e => setSort(e.target.value)}><option value="name">Name</option><option value="usage">Most used</option><option value="updated">Last updated</option></select></label>
    </div>
    {visibleSelected.length > 0 && canChange && <div className={styles.buttons}>
      <span>{visibleSelected.length} selected</span>
      <button onClick={() => change(visibleSelected, true)}>Block selected</button>
      <button onClick={() => change(visibleSelected, false)}>Allow selected</button>
    </div>}
    {visibleSelected.length === 1 && canChange && (blocked.has(visibleSelected[0]) || restricted.has(visibleSelected[0])) &&
      <form className={styles.inline} onSubmit={e => {
        e.preventDefault();
        const pkg = visibleSelected[0];
        const app = apps.find(a => a.package_name === pkg);
        request({ title: 'Grant additional time?', description: 'Allow ' + app?.label + ' for ' + grantMinutes + ' minutes. Its normal restrictions resume when the override expires.',
          action:'grant_time', body:{ expected_version:device.version, package_name:pkg, minutes:Number(grantMinutes) } });
      }}><label className={styles.field}>Additional minutes<input type="number" min="1" max="1440" required value={grantMinutes} onChange={e => setGrantMinutes(e.target.value)} /></label>
        <button>Grant additional time</button></form>}
    {!visible.length && <p className={styles.emptyText}>{apps.length ? 'No apps match this search and filter.' : 'No application inventory has been reported. Open JrujuTV Kids and sync the device.'}</p>}
    <ul className={styles.list}>{visible.slice(0, limit).map(app => {
      const pkg = app.package_name;
      const override = policy.overrides[pkg];
      return <li key={pkg} className={styles.app}>
        <label title={app.blockable ? 'Select for bulk change' : 'Protected package'}><input type="checkbox" disabled={!app.blockable || !canChange} checked={selected.includes(pkg)}
          aria-label={'Select ' + app.label} onChange={e => setSelected(items => e.target.checked ? [...items, pkg] : items.filter(item => item !== pkg))} /></label>
        <span className={styles.appIcon}>{app.icon_png ?
          // eslint-disable-next-line @next/next/no-img-element
          <img src={'data:image/png;base64,' + app.icon_png} width={32} height={32} alt="" loading="lazy" /> : <AppWindow size={21} />}</span>
        <div className={styles.appDetail}><strong>{app.label}</strong><code>{pkg}</code>
          <small>{app.blockable ? (blocked.has(pkg) ? 'Requested: blocked' : 'Requested: allowed') : 'Protected package'}{restricted.has(pkg) && ' · Time restrictions'}{app.system && ' · System app'}</small>
          <small>{'Device: ' + (app.suspended === true ? 'blocked' : app.suspended === false ? 'allowed' : 'unconfirmed')} · {when(app.updated_at)}</small>
          {override && Date.parse(override) > Date.now() && <small>Access until {when(override)}</small>}
          {app.usage_seconds != null && <small>Reported usage {duration(app.usage_seconds)}</small>}
        </div>
        <button disabled={!canChange || !app.blockable} onClick={() => change([pkg], !blocked.has(pkg))}>{blocked.has(pkg) ? 'Allow' : 'Block'}</button>
      </li>;
    })}</ul>
    {visible.length > limit && <button onClick={() => setLimit(value => value + 40)}>Show more apps ({visible.length - limit})</button>}
  </>;
}

function Restrictions({ data, confirmPolicy }: PanelProps) {
  const [web, setWeb] = useState(data.policy.web);
  const [entry, setEntry] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  function add() {
    const raw = entry.trim().toLowerCase().replace(/\.$/, '');
    if (raw.length > 253 || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(raw)) {
      setError('Enter a domain such as example.com, without a protocol, path or wildcard.'); return;
    }
    setWeb({ ...web, domains: [...new Set([...web.domains, raw])].sort() }); setEntry(''); setError('');
  }
  return <>
    <p>These rules govern domains and their subdomains in managed Chrome. Other browsers and apps can use their own connections. Encrypted content is private.</p>
    <label className={styles.field}>Domain policy<select value={web.mode} onChange={e => setWeb({ ...web, mode: e.target.value as typeof web.mode })}>
      <option value="blocklist">Block listed domains</option><option value="allowlist">Allow only listed domains</option></select></label>
    <form className={styles.inline} onSubmit={e => { e.preventDefault(); add(); }}>
      <label className={styles.field}>Domain<input value={entry} placeholder="example.com" onChange={e => setEntry(e.target.value)} /></label><button>Add domain</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {web.domains.length > 0 && <label className={styles.field}>Find a rule<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>}
    <ul className={styles.list}>{web.domains.filter(domain => domain.includes(query.toLowerCase())).map(domain =>
      <li key={domain} className={styles.row}><span>{domain}</span><button onClick={() => setWeb({ ...web, domains: web.domains.filter(d => d !== domain) })}>Remove {domain}</button></li>)}</ul>
    <button className={styles.primary} disabled={JSON.stringify(web) === JSON.stringify(data.policy.web)} onClick={() =>
      confirmPolicy('Save website restrictions?', web.mode === 'allowlist' ? 'Managed Chrome will only allow the listed domains. This can affect sign-in and captive portals.' :
        'Managed Chrome will block the listed domains when it receives the policy.', { ...data.policy, web })}>Save website rules</button>
  </>;
}

function TimeLimits({ data, confirmPolicy }: PanelProps) {
  const [limits, setLimits] = useState(data.policy.limits);
  const [timezone, setTimezone] = useState(data.policy.timezone);
  const apps = data.apps.filter(app => app.blockable);
  const [pkg, setPkg] = useState(apps[0]?.package_name ?? '');
  const [minutes, setMinutes] = useState('30');
  const [error, setError] = useState('');
  function save() {
    try { new Intl.DateTimeFormat(undefined, { timeZone: timezone }); }
    catch { setError('Enter a recognized timezone, for example Asia/Kolkata.'); return; }
    setError('');
    confirmPolicy('Save screen time limits?', 'The companion estimates app usage in the selected timezone. Enforcement is checked when Android permits background work.', { ...data.policy, limits, timezone });
  }
  return <>
    <p>Limits reset daily in the selected timezone. Remaining time uses the latest usage estimate reported by the device.</p>
    <label className={styles.field}>Device policy timezone<input value={timezone} onChange={e => setTimezone(e.target.value)} required /></label>
    <form className={styles.inline} onSubmit={e => { e.preventDefault(); setLimits({ ...limits, [pkg]: Number(minutes) }); }}>
      <label className={styles.field}>App<select value={pkg} onChange={e => setPkg(e.target.value)}>{apps.map(app => <option key={app.package_name} value={app.package_name}>{app.label}</option>)}</select></label>
      <label className={styles.field}>Minutes per day<input type="number" min="1" max="1440" required value={minutes} onChange={e => setMinutes(e.target.value)} /></label>
      <button disabled={!pkg}>Set limit</button>
    </form>
    <ul className={styles.list}>{Object.entries(limits).map(([key, value]) => {
      const app = data.apps.find(entry => entry.package_name === key);
      return <li key={key} className={styles.row}><div><strong>{app?.label || key}</strong>
        <small>{value}m daily{app?.usage_seconds != null && ' · ' + duration(Math.max(0, value * 60 - app.usage_seconds)) + ' remaining at last sync'}</small></div>
        <button onClick={() => { const next = { ...limits }; delete next[key]; setLimits(next); }}>Remove limit</button></li>;
    })}</ul>
    {error && <p role="alert">{error}</p>}
    <button className={styles.primary} onClick={save}>Save screen time</button>
  </>;
}

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
function Schedules({ data, confirmPolicy, mode }: PanelProps & { mode: Schedule['name'] }) {
  const schedules = data.policy.schedules.filter(s => s.name === mode);
  const [draft, setDraft] = useState<Schedule | null>(null);
  const [error, setError] = useState('');
  const [timezone, setTimezone] = useState(data.policy.timezone);
  const save = (next: Schedule[], label: string) => confirmPolicy(label,
    'This changes only the selected schedule. Other active limits and schedules continue to apply.',
    { ...data.policy, schedules: next, timezone });
  function submit() {
    if (!draft) return;
    try { new Intl.DateTimeFormat(undefined, {timeZone: timezone}); }
    catch { setError('Enter a recognized timezone, for example Asia/Kolkata.'); return; }
    if (!draft.days.length || !draft.packages.length || !draft.start || !draft.end || draft.start === draft.end) {
      setError('Select at least one day and app, and different start and end times.'); return;
    }
    save([...data.policy.schedules.filter(s => s.id !== draft.id), draft], 'Save ' + mode.toLowerCase() + ' schedule?');
  }
  return <>
    <p>Schedules use {data.policy.timezone}. An end time before the start time continues into the following day. Android may delay changes while the device sleeps.</p>
    <ul className={styles.list}>{schedules.map(s => <li className={styles.row} key={s.id}><div><strong>{s.start} – {s.end}</strong>
      <small>{s.days.map(day => weekdays[day - 1]).join(', ')} · {s.enabled ? 'Enabled' : 'Paused'} · {s.packages.length} apps</small></div>
      <div className={styles.buttons}><button onClick={() => { setDraft(s); setError(''); }}>Edit</button><button onClick={() => save(data.policy.schedules.filter(item => item.id !== s.id), 'Delete schedule?')}>Delete</button></div></li>)}</ul>
    {draft ? <form onSubmit={e => { e.preventDefault(); submit(); }}>
      <label className={styles.field}>Device policy timezone<input required value={timezone} onChange={e => setTimezone(e.target.value)} /></label>
      <div className={styles.inline}><label className={styles.field}>Starts<input type="time" required value={draft.start} onChange={e => setDraft({ ...draft, start: e.target.value })} /></label>
        <label className={styles.field}>Ends<input type="time" required value={draft.end} onChange={e => setDraft({ ...draft, end: e.target.value })} /></label></div>
      <fieldset className={styles.choices}><legend>Starts on</legend>{weekdays.map((day, index) => <label key={day}>
        <input type="checkbox" checked={draft.days.includes(index + 1)} onChange={e => setDraft({ ...draft, days: e.target.checked ? [...draft.days, index + 1].sort() : draft.days.filter(d => d !== index + 1) })} />{day}</label>)}</fieldset>
      <fieldset className={styles.choices}><legend>Restricted apps</legend>{data.apps.filter(app => app.blockable).map(app => <label key={app.package_name}>
        <input type="checkbox" checked={draft.packages.includes(app.package_name)} onChange={e => setDraft({ ...draft, packages: e.target.checked ? [...draft.packages, app.package_name] : draft.packages.filter(p => p !== app.package_name) })} />{app.label}</label>)}</fieldset>
      <label className={styles.check}><input type="checkbox" checked={draft.enabled} onChange={e => setDraft({ ...draft, enabled: e.target.checked })} /> Enable schedule</label>
      {error && <p role="alert">{error}</p>}<div className={styles.buttons}><button className={styles.primary}>Save schedule</button><button type="button" onClick={() => setDraft(null)}>Cancel</button></div>
    </form> : <button onClick={() => setDraft({ id: crypto.randomUUID(), name: mode, start: mode === 'Bedtime' ? '21:00' : '16:00', end: mode === 'Bedtime' ? '07:00' : '17:00', packages: [], enabled: true, days: [1,2,3,4,5,6,7] })}>Add schedule</button>}
  </>;
}

export function PolicyPanel({ section, ...props }: PanelProps & { section: Section }) {
  if (section === 'Website restrictions') return <Restrictions {...props} />;
  if (section === 'Screen time') return <TimeLimits {...props} />;
  if (section === 'Study mode' || section === 'Bedtime mode') return <Schedules {...props} mode={section === 'Study mode' ? 'Study' : 'Bedtime'} />;
  const enabled = props.data.policy.kiosk;
  return <><p>On this managed device, JrujuTV Kids asks Android to suspend eligible games, media and social apps, plus Chrome, YouTube and Play Store. JrujuTV Kids, emergency functions, system tools and unclassified apps remain available.</p>
    <button className={styles.primary} onClick={() => props.confirmPolicy((enabled ? 'Disable' : 'Enable') + ' JrujuTV only mode?',
      enabled ? 'Remove the dedicated-mode restrictions. Individual app blocks, limits and schedules still apply.' :
        'Suspend the eligible entertainment apps on this device. Keep the guardian recovery code accessible for offline exit.',
      { ...props.data.policy, kiosk: !enabled })}>{enabled ? 'Disable dedicated mode' : 'Enable dedicated mode'}</button></>;
}

export function ActivityPanel({ data, request }: { data: Dashboard; request: (confirm: Confirm) => void }) {
  const [minutes, setMinutes] = useState('15');
  const pending = data.requests.filter(r => r.status === 'pending');
  const days = new Map<string, number>();
  data.usage.forEach(row => days.set(row.day, (days.get(row.day) ?? 0) + row.usage_seconds));
  const label = (pkg: string) => data.apps.find(app => app.package_name === pkg)?.label || pkg;
  const permitted = data.device.state === 'active';
  return <>
    <h3>Access requests</h3>
    {pending.length > 0 && <label className={styles.field}>Temporary access duration<select value={minutes} onChange={e => setMinutes(e.target.value)}>
      {[5,15,30,60,120].map(n => <option key={n} value={n}>{n} minutes</option>)}</select></label>}
    {data.requests.length === 0 && <p>No access requests from this device.</p>}
    <ul className={styles.list}>{data.requests.map(r => <li className={styles.row} key={r.id}><div><strong>{label(r.package_name)}</strong><small>{printed(r.status)} · {when(r.created_at)}</small></div>
      {r.status === 'pending' && permitted && <div className={styles.buttons}>{(['reject', 'temporary', 'permanent'] as const).map(decision => {
        const action = decision === 'reject' ? 'Reject' : decision === 'temporary' ? 'Allow ' + minutes + 'm' : 'Allow permanently';
        return <button key={decision} onClick={() => request({title:action + '?',description:'Respond to the request for ' + label(r.package_name) + '.',action:'resolve',
          body:{request_id:r.id,expected_version:data.device.version,decision,...(decision === 'temporary' ? {minutes:Number(minutes)} : {})}})}>{action}</button>;
      })}</div>}</li>)}</ul>
    <h3>Usage history</h3>
    {days.size === 0 && <p>No authorized usage totals have been reported.</p>}
    {[...days].sort(([a], [b]) => b.localeCompare(a)).map(([day, seconds]) => <details className={styles.event} key={day}><summary>{day} · {duration(seconds)} reported app use</summary>
      <ul>{data.usage.filter(r => r.day === day).map(row => <li key={row.package_name}>{label(row.package_name)} · {duration(row.usage_seconds)}</li>)}</ul></details>)}
    <h3>Command history</h3>
    {data.commands.length === 0 && <p>No commands have been issued for this device.</p>}
    {data.commands.map(c => <details className={styles.event} key={c.id}><summary><ShieldCheck size={16} /> Version {c.version} · <b>{printed(c.status)}</b> · {when(c.created_at)}</summary>
      <p>Dispatched {when(c.dispatched_at)}<br />Acknowledged {when(c.acknowledged_at)}<br />Retries {c.retry_count}</p>{c.reason && <p>{c.reason}</p>}</details>)}
  </>;
}
