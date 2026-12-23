'use client';

import { useMemo, useState } from 'react';
import { AppWindow, Search, ShieldCheck } from 'lucide-react';
import type { Confirm, ConfirmPolicy, Section } from './DeviceControl';
import { kidsRelease } from '@/constants/kidsRelease';
import { ROUTES } from '@/constants/nav';
import { commandLabel, duration, protection, when, type Dashboard, type Device, type Schedule } from './device-data';
import styles from './DeviceControl.module.css';

type PanelProps = { data: Dashboard; confirmPolicy: ConfirmPolicy };
const filters = ['All', 'Eligible', 'Blocked', 'Restriction enabled', 'Restricted', 'System apps'] as const;
const printed = (label: string) => label.replaceAll('_', ' ');

export function ApplicationPanel({ data, confirmPolicy, request, busy }: PanelProps & { busy: boolean; request: (confirmation: Confirm) => void }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<(typeof filters)[number]>('All');
  const [sort, setSort] = useState('name');
  const [selected, setSelected] = useState<string[]>([]);
  const [limit, setLimit] = useState(40);
  const [grantMinutes, setGrantMinutes] = useState('15');
  const { apps, device, policy } = data;
  const { managed, canRestrict, enhanced, currentGate } = protection(device);
  const canChange = !busy && canRestrict;
  const now = Date.now();
  const blocked = useMemo(() => new Set(policy.blocked), [policy.blocked]);
  const restricted = useMemo(() => new Set([
    ...Object.keys(policy.temporary ?? {}).filter(pkg => Date.parse(policy.temporary![pkg]) > now),
    ...Object.keys(policy.limits),
    ...policy.schedules.filter(item => item.enabled).flatMap(item => item.packages),
  ]), [now, policy.temporary, policy.limits, policy.schedules]);
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return apps.filter(app => {
      if (!app.label.toLowerCase().includes(term) && !app.package_name.toLowerCase().includes(term)) return false;
      switch (filter) {
        case 'Eligible': return app.blockable;
        case 'Restriction enabled': return currentGate && app.gated === true;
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
  }, [apps, blocked, currentGate, filter, query, restricted, sort]);
  function change(packages: string[], block: boolean) {
    const next = new Set(blocked);
    packages.forEach(pkg => block ? next.add(pkg) : next.delete(pkg));
    const label = packages.length === 1 ? apps.find(app => app.package_name === packages[0])?.label ?? packages[0] : packages.length + ' apps';
    const title = (block ? (managed ? 'Block ' : 'Restrict ') : 'Allow ') + label + '?';
    const enforcement = managed ? 'Android will attempt to suspend eligible apps on this device.' :
      'Kids will try to show its restriction screen when these apps open. Android keeps them installed and running.';
    confirmPolicy(title, block ? enforcement + ' Temporary access takes priority until it expires.' :
      'Remove the manual rule. Any time limits, temporary restrictions and schedules still apply.', { ...policy, blocked: [...next].sort() });
  }
  const visibleSelected = visible.filter(app => selected.includes(app.package_name) && app.blockable).map(app => app.package_name);
  const single = visibleSelected.length === 1 ? visibleSelected[0] : '';
  const selectionName = apps.find(app => app.package_name === single)?.label;
  const absent = policy.blocked.filter(pkg => !apps.some(app => app.package_name === pkg && app.blockable));
  const timed = (action: string, pkg: string, title: string, description: string, minutes?: number) =>
    request({ action, title, description, body: { expected_version: device.version, package_name: pkg, minutes } });
  return <>
    {device.state !== 'active' ? <p>These are historical observations. New restrictions are disabled.</p> :
      !canRestrict ? <p className={styles.notice}>App restrictions are off. For an Enhanced link, check notifications, Usage Access and Display over other apps with your child. Kids {kidsRelease.version} starts protection automatically once setup is complete.</p> :
      <p>{managed ? 'Block requests Android suspension. Only the phone can confirm the result.' :
        'Restrict requests the Kids screen. An encounter means the phone reported showing it. It does not suspend the app.'} Select one app for timed changes.</p>}
    {absent.length > 0 && device.state === 'active' && <button disabled={busy} onClick={() => change(absent, false)}>Remove manual rules for unavailable apps ({absent.length})</button>}
    <div className={styles.filters}>
      <label className={styles.search}><Search size={16} /><input aria-label="Search installed apps" type="search" placeholder="Search name or package" value={query} onChange={e => { setQuery(e.target.value); setLimit(40); }} /></label>
      <label>Filter<select value={filter} onChange={e => { setFilter(e.target.value as typeof filter); setLimit(40); }}>
        {filters.map(value => <option key={value} value={value}>{value === 'Blocked' ? 'Android suspended' : value === 'Restricted' ? 'Has rules' : value}</option>)}</select></label>
      <label>Sort<select value={sort} onChange={e => setSort(e.target.value)}><option value="name">Name</option><option value="usage">Most used</option><option value="updated">Last updated</option></select></label>
    </div>
    {visibleSelected.length > 0 && canChange && <div className={styles.buttons}>
      <span>{visibleSelected.length} selected</span>
      <button onClick={() => change(visibleSelected, true)}>{managed ? 'Block' : 'Restrict'} selected</button>
      <button onClick={() => change(visibleSelected, false)}>Allow selected</button>
    </div>}
    {single && canChange && <form className={styles.inline} onSubmit={e => {
      e.preventDefault();
      const action = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
      if (!action || (action === 'restrict' && !device.app_version)) return;
      const grant = action === 'grant';
      const duration = Number(grantMinutes);
      timed(grant ? 'grant_time' : 'restrict_time', single,
        grant ? 'Grant additional time?' : 'Set a temporary restriction?',
        (grant ? 'Allow ' : 'Request a restriction for ') + selectionName + ' for ' + duration +
          ' minutes from confirmation. Sync may take time. Temporary access overrides other rules until it expires.', duration);
    }}>
      <label className={styles.field}>Minutes for {selectionName}<input type="number" min="1" max="1440" required value={grantMinutes} onChange={e => setGrantMinutes(e.target.value)} /></label>
      {device.app_version ? <button value="restrict">Restrict temporarily</button> :
        <small>Timed restrictions require an updated Kids app.</small>}
      {(blocked.has(single) || restricted.has(single) || policy.kiosk) && <button value="grant">Grant additional time</button>}
    </form>}
    {!visible.length && <p className={styles.emptyText}>{apps.length ? 'No apps match this search and filter.' : 'Waiting for the first automatic app report. Check the phone’s connection and permissions if this continues.'}</p>}
    <ul className={styles.list}>{visible.slice(0, limit).map(app => {
      const pkg = app.package_name;
      const override = policy.overrides[pkg];
      const temporary = policy.temporary?.[pkg];
      const manual = blocked.has(pkg);
      const observed = app.suspended === true ? 'Android suspension confirmed' :
        app.suspended === false ? 'Android reports no suspension' : 'Android state unknown';
      return <li key={pkg} className={styles.app}>
        <label title={app.blockable ? 'Select for bulk change' : 'Protected package'}><input type="checkbox" disabled={!app.blockable || !canChange} checked={selected.includes(pkg)}
          aria-label={'Select ' + app.label} onChange={e => setSelected(items => e.target.checked ? [...items, pkg] : items.filter(item => item !== pkg))} /></label>
        <span className={styles.appIcon}>{app.icon_png ?
          // eslint-disable-next-line @next/next/no-img-element
          <img src={'data:image/png;base64,' + app.icon_png} width={32} height={32} alt="" loading="lazy" /> : <AppWindow size={21} />}</span>
        <div className={styles.appDetail}><strong>{app.label}</strong><code>{pkg}</code>
          <small>{!app.blockable ? 'Protected or unavailable' : manual ? 'Requested · ' + (managed ? 'Android suspension' : 'App restriction') : 'No manual rule'}{restricted.has(pkg) && ' · Time rules'}{app.system && ' · System app'}</small>
          {(managed || app.suspended === true) && <small>{observed} · {when(app.updated_at)}</small>}
          {enhanced && app.blockable && <small>{currentGate && app.gated != null ?
            (app.gated ? 'Restriction enabled' : 'Restriction screen off') + ' · ' + when(device.gate_observed_at ?? null) :
            'Waiting for device confirmation'}</small>}
          {app.encountered_at && <small>Restriction encountered · reported {when(app.encountered_at)}</small>}
          {override && Date.parse(override) > now && <small>Access until {when(override)} <button disabled={busy} onClick={() =>
            timed('revoke_time', pkg, 'End temporary access?', 'Resume the remaining rules for ' + app.label + ' at the next sync.')}>End access</button></small>}
          {temporary && Date.parse(temporary) > now && <small>Temporary rule until {when(temporary)} <button disabled={busy} onClick={() =>
            timed('cancel_restriction', pkg, 'Cancel timed restriction?', 'Other rules for ' + app.label + ' stay in place.')}>Cancel rule</button></small>}
          {app.usage_seconds != null && <small>Reported usage {duration(app.usage_seconds)}</small>}
        </div>
        <button disabled={busy || (!manual && (!canChange || !app.blockable))} onClick={() => change([pkg], !manual)}>{manual ? 'Allow' : managed ? 'Block' : 'Restrict'}</button>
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
  const { web: chrome, filtered_browser: browser } = data.device.capabilities;
  const scope = [chrome && 'managed Chrome', browser && 'the JrujuTV Kids browser'].filter(Boolean).join(' and ');
  if (!scope) return <>
    <p>Browser filtering is unavailable. You can still clear the saved rules.</p>
    <button onClick={() => confirmPolicy('Clear website rules?', 'Remove saved domain rules at the next supported sync.',
      { ...data.policy, web: { mode: 'blocklist', domains: [] } })}>Clear website rules</button>
  </>;
  function add() {
    // Convert international names to the same ASCII host format used by Android.
    const value = entry.trim().replace(/\.$/, '');
    let raw = '';
    if (value && !/[\s:/\\@?#%*]/.test(value)) {
      try { raw = new URL('https://' + value).hostname; }
      catch { /* The hostname check below reports invalid input. */ }
    }
    if (raw.length > 253 || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(raw)) {
      setError('Enter a domain such as example.com, without a protocol, path or wildcard.'); return;
    }
    if (web.domains.includes(raw)) { setError('This domain is already listed.'); return; }
    if (web.domains.length >= 250) { setError('Remove a domain before adding more than 250 rules.'); return; }
    setWeb({ ...web, domains: [...web.domains, raw].sort() }); setEntry(''); setError('');
  }
  return <>
    <p>These rules cover domains and subdomains in {scope} only. Other browsers and apps can use their own connections. HTTPS content stays private.</p>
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
      confirmPolicy('Save website restrictions?', (web.mode === 'allowlist' ?
        'Request access to listed domains only. An empty list denies all sites and can affect sign-in. ' :
        'Request a block for the listed domains. ') + 'This applies to ' + scope + ' after synchronization.', { ...data.policy, web })}>Save website rules</button>
  </>;
}

function ruleEffect(device: Device) {
  const { managed, enhanced } = protection(device);
  if (managed) return 'Android will attempt to suspend eligible apps while these rules apply.';
  if (enhanced) return 'Kids will try to show its restriction screen when a selected app opens.';
  return 'Reminders only. Apps stay available. These rules can restrict apps once Enhanced protection is running.';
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
    confirmPolicy('Save screen time limits?', ruleEffect(data.device) + ' Changes to the timezone affect all schedules and daily limits.', { ...data.policy, limits, timezone });
  }
  if (!data.device.capabilities.usage) return <>
    <p>Usage Access is off. Daily limits need this permission. You can remove saved limits or enable access on the phone.</p>
    <button onClick={() => confirmPolicy('Clear daily limits?', 'Schedules and other app rules stay in place.', { ...data.policy, limits: {} })}>Clear daily limits</button>
  </>;
  return <>
    <p className={styles.notice}>{ruleEffect(data.device)}</p>
    <p>Limits reset daily in the selected timezone. Remaining time uses the latest usage estimate reported by the device.</p>
    <label className={styles.field}>Device policy timezone<input value={timezone} onChange={e => setTimezone(e.target.value)} required /></label>
    <form className={styles.inline} onSubmit={e => { e.preventDefault(); setLimits({ ...limits, [pkg]: Number(minutes) }); }}>
      <label className={styles.field}>App<select value={pkg} onChange={e => setPkg(e.target.value)}>{apps.map(app => <option key={app.package_name} value={app.package_name}>{app.label}</option>)}</select></label>
      <label className={styles.field}>Minutes per day<input type="number" min="1" max="1440" required value={minutes} onChange={e => setMinutes(e.target.value)} /></label>
      <button disabled={!apps.some(app => app.package_name === pkg)}>Set limit</button>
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
  const save = (next: Schedule[], label: string, zone = data.policy.timezone) => confirmPolicy(label,
    ruleEffect(data.device) + ' Other rules remain active. Timezone changes affect every schedule and daily limit.',
    { ...data.policy, schedules: next, timezone: zone });
  function submit() {
    if (!draft) return;
    try { new Intl.DateTimeFormat(undefined, {timeZone: timezone}); }
    catch { setError('Enter a recognized timezone, for example Asia/Kolkata.'); return; }
    if (!draft.days.length || !draft.packages.length || !draft.start || !draft.end || draft.start === draft.end) {
      setError('Select at least one day and app, and different start and end times.'); return;
    }
    save([...data.policy.schedules.filter(s => s.id !== draft.id), draft], 'Save ' + mode.toLowerCase() + ' schedule?', timezone);
  }
  return <>
    <p className={styles.notice}>{data.device.capabilities.schedules ? ruleEffect(data.device) : 'Schedules unavailable. You can still delete saved schedules.'}</p>
    <p>Schedules use {data.policy.timezone}. An end time before the start time continues into the following day. Android may delay changes while the device sleeps.</p>
    <ul className={styles.list}>{schedules.map(s => <li className={styles.row} key={s.id}><div><strong>{s.start} – {s.end}</strong>
      <small>{s.days.map(day => weekdays[day - 1]).join(', ')} · {s.enabled ? 'Enabled' : 'Paused'} · {s.packages.length} apps</small></div>
      <div className={styles.buttons}><button disabled={!data.device.capabilities.schedules} onClick={() => { setDraft(s); setError(''); }}>Edit</button>
        <button disabled={!data.device.capabilities.schedules} onClick={() => save(data.policy.schedules.map(item => item.id === s.id ? { ...s, enabled: !s.enabled } : item), s.enabled ? 'Pause schedule?' : 'Resume schedule?')}>{s.enabled ? 'Pause' : 'Resume'}</button>
        <button onClick={() => save(data.policy.schedules.filter(item => item.id !== s.id), 'Delete schedule?')}>Delete</button></div></li>)}</ul>
    {data.device.capabilities.schedules && (draft ? <form onSubmit={e => { e.preventDefault(); submit(); }}>
      <label className={styles.field}>Device policy timezone<input required value={timezone} onChange={e => setTimezone(e.target.value)} /></label>
      <div className={styles.inline}><label className={styles.field}>Starts<input type="time" required value={draft.start} onChange={e => setDraft({ ...draft, start: e.target.value })} /></label>
        <label className={styles.field}>Ends<input type="time" required value={draft.end} onChange={e => setDraft({ ...draft, end: e.target.value })} /></label></div>
      <fieldset className={styles.choices}><legend>Starts on</legend>{weekdays.map((day, index) => <label key={day}>
        <input type="checkbox" checked={draft.days.includes(index + 1)} onChange={e => setDraft({ ...draft, days: e.target.checked ? [...draft.days, index + 1].sort() : draft.days.filter(d => d !== index + 1) })} />{day}</label>)}</fieldset>
      <fieldset className={styles.choices}><legend>Apps in this schedule</legend>{data.apps.filter(app => app.blockable).map(app => <label key={app.package_name}>
        <input type="checkbox" checked={draft.packages.includes(app.package_name)} onChange={e => setDraft({ ...draft, packages: e.target.checked ? [...draft.packages, app.package_name] : draft.packages.filter(p => p !== app.package_name) })} />{app.label}</label>)}</fieldset>
      <label className={styles.check}><input type="checkbox" checked={draft.enabled} onChange={e => setDraft({ ...draft, enabled: e.target.checked })} /> Enable schedule</label>
      {error && <p role="alert">{error}</p>}<div className={styles.buttons}><button className={styles.primary}>Save schedule</button><button type="button" onClick={() => setDraft(null)}>Cancel</button></div>
    </form> : <button onClick={() => setDraft({ id: crypto.randomUUID(), name: mode, start: mode === 'Bedtime' ? '21:00' : '16:00', end: mode === 'Bedtime' ? '07:00' : '17:00', packages: [], enabled: true, days: [1,2,3,4,5,6,7] })}>Add schedule</button>)}
  </>;
}

export function PolicyPanel({ section, ...props }: PanelProps & { section: Section }) {
  if (section === 'Website restrictions') return <Restrictions {...props} />;
  if (section === 'Screen time') return <TimeLimits {...props} />;
  if (section === 'Study mode' || section === 'Bedtime mode') return <Schedules {...props} mode={section === 'Study mode' ? 'Study' : 'Bedtime'} />;
  const enabled = props.data.policy.kiosk;
  return <><p>{props.data.device.capabilities.kiosk ? 'This mode selectively restricts eligible entertainment apps. ' + ruleEffect(props.data.device) :
    'This mode is unavailable. You can still remove the saved rule.'} JrujuTV Kids, emergency functions, system tools and unclassified apps remain available.</p>
    <button className={styles.primary} onClick={() => props.confirmPolicy((enabled ? 'Disable' : 'Enable') + ' JrujuTV only mode?',
      enabled ? 'Remove the dedicated-mode restrictions. Individual app blocks, limits and schedules still apply.' :
        ruleEffect(props.data.device) + ' Keep the guardian recovery code accessible for offline exit.',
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
        const action = decision === 'reject' ? 'Reject' : decision === 'temporary' ? 'Allow ' + minutes + 'm' : 'Remove app rules';
        const effect = decision === 'temporary' ? 'Access begins at confirmation and may be delayed by sync.' :
          decision === 'permanent' ? 'Remove individual rules, limits and schedule entries. Entertainment mode or other Android policies may still restrict this app.' : 'Keep existing rules.';
        return <button key={decision} onClick={() => request({title:action + '?',description:label(r.package_name) + ' · ' + effect,action:'resolve',
          body:{request_id:r.id,expected_version:data.device.version,decision,...(decision === 'temporary' ? {minutes:Number(minutes)} : {})}})}>{action}</button>;
      })}</div>}</li>)}</ul>
    <h3>Usage history</h3>
    {days.size === 0 && <p>No authorized usage totals have been reported.</p>}
    {[...days].sort(([a], [b]) => b.localeCompare(a)).map(([day, seconds]) => <details className={styles.event} key={day}><summary>{day} · {duration(seconds)} reported app use</summary>
      <ul>{data.usage.filter(r => r.day === day).map(row => <li key={row.package_name}>{label(row.package_name)} · {duration(row.usage_seconds)}</li>)}</ul></details>)}
    <h3>Command history</h3>
    {data.commands.length === 0 && <p>No commands have been issued for this device.</p>}
    {data.commands.map(c => <details className={styles.event} key={c.id}><summary><ShieldCheck size={16} /> Version {c.version} · <b>{commandLabel(c.status)}</b> · {when(c.created_at)}</summary>
      <p>Requested {when(c.created_at)}<br />Last push attempt {when(c.attempt_at)}<br />
        Push accepted {when(c.accepted_at)}<br />Fetched by device {when(c.fetched_at)}<br />
        Applying {when(c.applying_at)}<br />Acknowledged {when(c.acknowledged_at)}<br />
        Push attempts {c.retry_count}</p>{c.reason && <p>{c.reason}</p>}</details>)}
    {Boolean(data.events?.length) && <>
      <h3>Recent device activity</h3>
      <ul className={styles.list}>{data.events?.map((event, i) => <li className={styles.row} key={event.created_at + i}>
        <span>{printed(event.kind)}{event.detail && ' · ' + printed(event.detail)}</span><small>{when(event.created_at)}</small>
      </li>)}</ul>
    </>}
  </>;
}

export function SettingsPanel({ device, busy, request }: { device: Device; busy: boolean; request: (confirm: Confirm) => void }) {
  const [nickname, setNickname] = useState(device.name);
  const caps = device.capabilities;
  const { managed, enhanced } = protection(device);
  const state = (flag: boolean | undefined) => flag == null ? 'Not reported' : flag ? 'Yes' : 'No';
  const name = nickname.trim();
  const checks = [
    ['Installed Kids version', device.app_version || 'Not reported'],
    ['Last contact', when(device.last_seen)],
    ['App inventory', when(device.inventory_at)],
    ['Notifications allowed', state(caps.notifications)],
    ['Usage Access', state(caps.usage)],
    ['Display over other apps', state(caps.overlay)],
    ['Background work allowed', state(caps.background)],
    ['Push registered', state(device.push_registered)],
    ['Restriction screen running', state(caps.gate)],
    ['Android suspension available', state(caps.suspend)],
    ['Managed Chrome', state(caps.web)],
    ['Kids browser filtering', state(caps.filtered_browser)],
  ];
  return <>
    {device.state === 'active' && <>
      <form className={styles.inline} onSubmit={e => {
        e.preventDefault();
        if (name && name !== device.name) request({ title: 'Change nickname?', description: 'Use ' + name + ' on this dashboard.',
          action: 'rename', body: { name, expected_version: device.version } });
      }}>
        <label className={styles.field}>Device nickname<input required maxLength={80} value={nickname} onChange={e => setNickname(e.target.value)} /></label>
        <button disabled={busy || !name || name === device.name}>Save nickname</button>
      </form>
      <h3>Latest device report</h3>
      <dl className={styles.checks}>{checks.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
      {caps.profile_owner && <p>Android limits profile management to that profile. Personal apps remain outside that authority.</p>}
      {!managed && !enhanced && <p>Enhanced Family Protection starts automatically on supported phones with an Enhanced link and the required Android permissions. Standard links provide reminders.</p>}
      {(caps.background === false || device.push_registered === false) && <p className={styles.notice}>Updates may be delayed. Check connectivity and background battery settings with your child. Kids retries automatically.</p>}
      <a className={styles.guideLink} href={ROUTES.kidsDownload} target="_blank" rel="noreferrer">Download JrujuTV Kids {kidsRelease.version} and view the update guide</a>
      <h3>Recovery and unlinking</h3>
      <p>Keep this device connected until it confirms removal of the JrujuTV rules. For offline recovery, use Parent recovery in Kids with your saved guardian code. Reconnect to finish.</p>
      <button disabled={busy} onClick={() => request({ title: 'Unlink ' + device.name + '?',
        description: 'Restore access and end reporting. Apps, files and accounts stay on the phone. Android management on dedicated phones can remain in place.',
        action: 'unlink', body: { expected_version: device.version } })}>Unlink device</button>
    </>}
    {device.state === 'unlinking' && <p>Waiting for the phone to confirm removal of the rules. Keep it connected or use Parent recovery on the device.</p>}
    {device.state === 'revoked' && <>
      <p>Link revoked. You can remove the historical record from JrujuTV. This action sends nothing to the phone.</p>
      <button disabled={busy} onClick={() => request({ title: 'Delete this unlinked cloud record?',
        description: 'This permanently removes this device’s JrujuTV cloud inventory, rules, commands and usage history. Your phone and its contents stay unchanged.',
        action: 'erase', body: {} })}>Delete unlinked cloud record</button>
    </>}
  </>;
}
