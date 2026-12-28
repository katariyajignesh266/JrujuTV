import type { Dashboard } from './device-data';

export type WebsiteReport = {
  title: string;
  detail: string;
  tone: 'ok' | 'action' | 'pending' | 'neutral';
};

const setup = 'In Kids, open Website protection, choose Set up website protection and approve the local VPN together.';

// A successful command or an active app restriction screen alone cannot tell
// us if the DNS filter is running or which rules it has actually loaded.
export function websiteReport(data: Dashboard, now: number, disconnected: boolean, refreshing = false): WebsiteReport {
  const { device, commands } = data;
  const { capabilities, website_state: state, website_version: version, website_observed_at: observed } = device;
  const command = commands.find(item => item.version === device.version);
  const needsRules = data.policy.web.mode === 'allowlist' || data.policy.web.domains.length > 0;
  const current = version === device.version;
  const pending = { tone: 'pending', title: 'Synchronization pending', detail: 'Waiting for the phone to confirm the latest rules.' } as const;
  if (disconnected || device.state !== 'active') return {
    tone: 'neutral', title: 'Status unavailable', detail: 'The dashboard cannot confirm the latest device report.',
  };
  if (device.needs_sign_in) return {
    tone: 'action', title: 'Sign-in required', detail: 'Sign in again with the same child account in Kids to resume updates.',
  };
  if (capabilities.notifications === false || device.management_mode === 'notification_permission_required') return {
    tone: 'action', title: 'Permission required', detail: 'Allow notifications for JrujuTV Kids to resume protection and reporting.',
  };
  if (!state) {
    const scope = [capabilities.web && 'managed Chrome', capabilities.filtered_browser && 'the JrujuTV Kids browser'].filter(Boolean).join(' and ');
    return {
      tone: 'neutral', title: 'No device-wide report',
      detail: (scope ? 'This phone reports support for ' + scope + ' only. ' : '') +
        'For other browsers, use a version of Kids with Website protection and allow its local VPN.',
    };
  }
  const contactAge = device.last_seen ? now - Date.parse(device.last_seen) : NaN;
  if (state === 'offline' || !Number.isFinite(contactAge) || contactAge < -60_000 || contactAge > 30 * 60_000) return {
    tone: 'pending', title: state === 'offline' ? 'Device offline' : 'Device may be offline',
    detail: 'Protection is unconfirmed. Saved changes sync when the phone reconnects.',
  };
  switch (state) {
    case 'permission_required': return { tone: 'action', title: 'Permission required', detail: setup };
    case 'inactive': return { tone: 'neutral', title: 'Protection inactive', detail: setup };
    case 'interrupted': return {
      tone: 'action', title: 'Protection interrupted', detail: 'Check VPN access and background battery settings for Kids. ' + setup,
    };
    case 'private_dns': return {
      tone: 'action', title: 'Protection interrupted', detail: 'Private DNS can bypass the filter. Review Android network settings together.',
    };
    case 'vpn_conflict': return {
      tone: 'action', title: 'Protection interrupted', detail: 'Another VPN is in use. Android allows one VPN per profile. Review VPN settings together.',
    };
    case 'failed': return {
      tone: 'action', title: 'Protection interrupted', detail: 'Kids could not start the filter. Check the connection and reopen Website protection on the phone.',
    };
  }
  if (refreshing) return pending;
  if (!current && command && ['failed', 'unsupported', 'expired'].includes(command.status)) return {
    tone: 'action', title: 'Synchronization failed', detail: command.reason || 'Check the phone’s connection and the sync message in Kids.',
  };
  if (!current || state === 'starting') return pending;
  const age = observed ? now - Date.parse(observed) : NaN;
  if (state !== 'active' || capabilities.notifications !== true || !Number.isFinite(age) || age < -60_000 || age > 10 * 60_000) return {
    tone: 'pending', title: 'Waiting for a fresh report', detail: 'The phone has not confirmed current protection recently. Check connectivity and background access.',
  };
  return {
    tone: 'ok', title: 'Protection active',
    detail: needsRules
      ? 'Restrictions applied to Android DNS lookups. Chrome may still use open connections or cached IP addresses.'
      : 'The saved blocklist is empty. Browsers may take time to refresh a previous block.',
  };
}
