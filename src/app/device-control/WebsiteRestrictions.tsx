'use client';

import { useState } from 'react';
import { Check, Clock3, Globe2, Plus, ShieldAlert, ShieldCheck, ShieldOff, Trash2 } from 'lucide-react';
import type { ConfirmPolicy } from './DeviceControl';
import { when, type Dashboard } from './device-data';
import type { WebsiteReport } from './website-report';
import { addWebsite, detectWebsite, youtubeAliases } from './website-rules';
import styles from './DeviceControl.module.css';

type Props = {
  data: Dashboard;
  report: WebsiteReport;
  busy: boolean;
  confirmPolicy: ConfirmPolicy;
};

export default function WebsiteRestrictions({ data, report, busy, confirmPolicy }: Props) {
  const { device, policy } = data;
  const [web, setWeb] = useState(policy.web);
  const [entry, setEntry] = useState('');
  const [query, setQuery] = useState('');
  const [showError, setShowError] = useState(false);
  const supported = Boolean(device.website_state);
  const editable = supported || device.capabilities.web || device.capabilities.filtered_browser;
  const blocking = web.mode === 'blocklist';
  const candidate = entry.trim() ? addWebsite(web.domains, entry, supported) : null;
  const next = candidate?.domains ? { ...web, domains: candidate.domains } : web;
  const changed = (draft: typeof web) => draft.mode !== policy.web.mode ||
    draft.domains.length !== policy.web.domains.length || draft.domains.some(domain => !policy.web.domains.includes(domain));
  const dirty = changed(web);
  const search = query.trim().toLowerCase();
  const searchedDomain = search && detectWebsite(search).domain;
  const visible = web.domains.filter(domain => domain.includes(search) || domain === searchedDomain);
  const StatusIcon = { ok: ShieldCheck, neutral: ShieldOff, pending: Clock3, action: ShieldAlert }[report.tone];
  const version = device.website_version;
  const pending = supported && version !== device.version && device.state === 'active';

  function add(value: string) {
    const result = addWebsite(web.domains, value, supported);
    if (!result.domains) { setShowError(true); return; }
    setWeb({ ...web, domains: result.domains });
    setEntry(''); setQuery(''); setShowError(false);
  }

  function save() {
    const count = next.domains.length;
    const sites = count <= 3 ? next.domains.join(', ') : count + ' websites';
    const effect = blocking
      ? count ? 'Block ' + sites + ' and their subdomains.' : 'Remove all website restrictions.'
      : count ? 'Allow only ' + sites + ' and their subdomains. This can interrupt apps and sign-in.'
        : 'An empty allowlist denies every website covered by the filter. This can interrupt apps and sign-in.';
    const scope = supported
      ? 'The phone will sync automatically. Other browsers need the Kids VPN and Android DNS.'
      : 'This phone has not reported device-wide protection. Only supported browsers can apply these rules.';
    confirmPolicy('Save website restrictions?', effect + ' ' + scope, { ...policy, web: next });
  }

  return <>
    <div className={styles.webStatus} role="status" data-tone={report.tone}>
      <StatusIcon aria-hidden size={21} />
      <div>
        <strong>{report.title}</strong>
        <p>{report.detail}</p>
        {device.website_observed_at && <small>Last report {when(device.website_observed_at)}
          {version != null && version > 0 && ' · Received version ' + version}</small>}
        {pending && <small>Version {device.version} is still unconfirmed</small>}
      </div>
    </div>
    {supported && <details className={styles.webHelp}>
      <summary>Which browsers are covered?</summary>
      <p>The local VPN filters new Android DNS lookups in browsers such as Chrome, including private tabs, and in apps on this profile.
        Encrypted or custom DNS, cached pages and open connections can bypass a change. HTTPS content stays private.</p>
      {device.capabilities.filtered_browser && <p>The Kids browser also checks the website address directly.</p>}
      {device.capabilities.web && <p>Managed Chrome also supports separate browser rules.</p>}
    </details>}
    {editable ? <>
      <div className={styles.webEditor}>
        <label className={styles.field}>Domain policy
          <select disabled={busy} value={web.mode} onChange={e => setWeb({ ...web, mode: e.target.value as typeof web.mode })}>
            <option value="blocklist">Block listed domains</option><option value="allowlist">Allow only listed domains</option>
          </select>
        </label>
        <form className={styles.inline} onSubmit={e => { e.preventDefault(); add(entry); }}>
          <label className={styles.field}>Website or full URL
            <input disabled={busy} value={entry} placeholder="example.com" inputMode="url" autoCapitalize="none" autoComplete="off"
              spellCheck={false} autoCorrect="off" aria-invalid={showError && Boolean(candidate?.error)}
              onChange={e => { setEntry(e.target.value); setShowError(false); }} />
          </label>
          <button disabled={busy || !candidate}><Plus aria-hidden size={16} />Add</button>
        </form>
      </div>
      {!blocking && <p className={styles.notice}>Only listed sites and their subdomains will be allowed. An empty list blocks all covered sites. Other apps and sign-in may stop working.</p>}
      {candidate?.domain && <div className={styles.webPreview} role="status">
        <Check aria-hidden size={17} />
        <div>{blocking ? 'Block' : 'Allow'} <strong>{candidate.domain}</strong> and all its subdomains
          {candidate.domain === 'youtube.com' && supported && <small>Includes {youtubeAliases.join(' and ')}</small>}
          {candidate.replaced.length > 0 && <small>Replaces {candidate.replaced.join(', ')}</small>}
        </div>
      </div>}
      {candidate?.error && (showError || dirty) && <p role="alert">{candidate.error}</p>}
    </> : <p>Check setup in Kids to add rules. You can still clear existing restrictions.</p>}
    <div className={styles.webHeading}>
      <h3>{blocking ? 'Blocked websites' : 'Allowed websites'} <span>{web.domains.length}</span></h3>
      {web.domains.length > 0 && <label className={styles.field}>Find a rule
        <input type="search" value={query} placeholder="Optional" onChange={e => setQuery(e.target.value)} />
      </label>}
    </div>
    {web.domains.length > 0 && <small>Each rule covers all pages and subdomains of the address shown.</small>}
    {visible.length === 0 ? <p>{web.domains.length ? 'No websites match this search.' : 'No websites listed yet.'}</p> :
      <ul className={styles.webList}>{visible.map(domain => {
        const whole = detectWebsite(domain).domain;
        const expand = whole && whole !== domain && !web.domains.includes(whole);
        return <li key={domain}>
          <Globe2 aria-hidden size={19} />
          <div><strong>{domain}</strong>
            {domain === 'youtube.com' && supported && <small>Includes {youtubeAliases.join(' and ')}</small>}
            {editable && expand && <small>To include the whole site, <button disabled={busy || Boolean(candidate)}
              onClick={() => add(domain)}>use {whole}</button></small>}
          </div>
          {editable && <button disabled={busy} aria-label={'Remove ' + domain} onClick={() => {
            setWeb({ ...web, domains: web.domains.filter(item => item !== domain) });
            if (web.domains.length === 1) setQuery('');
          }}><Trash2 aria-hidden size={16} />Remove</button>}
        </li>;
      })}</ul>}
    {editable ? <div className={styles.webActions}>
      <button className={styles.primary} disabled={busy || Boolean(candidate?.error) || !changed(next)} onClick={save}>Save website rules</button>
      {dirty && <button disabled={busy} onClick={() => { setWeb(policy.web); setEntry(''); setQuery(''); }}>Discard changes</button>}
      {dirty && <small>Unsaved changes</small>}
    </div> : (!blocking || web.domains.length > 0) && <button disabled={busy}
      onClick={() => confirmPolicy('Clear website rules?', 'Remove saved rules at the next sync.',
        { ...policy, web: { mode: 'blocklist', domains: [] } })}>Clear website rules</button>}
  </>;
}
