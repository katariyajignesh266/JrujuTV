import { createClient } from '@/lib/supabase/client';

export type Child = { id: string; display_name: string };
export type Device = {
  id: string; child_id: string; name: string; manufacturer: string; model: string;
  android_version: string; management_mode: string; last_seen: string | null; inventory_at: string | null;
  capabilities: {
    suspend?: boolean; usage?: boolean; schedules?: boolean; web?: boolean; kiosk?: boolean;
    gate?: boolean; notifications?: boolean; overlay?: boolean; background?: boolean;
    profile_owner?: boolean; admin?: boolean; filtered_browser?: boolean;
  };
  gate_version?: number | null; gate_observed_at?: string | null;
  website_state?: 'active' | 'inactive' | 'starting' | 'interrupted' | 'permission_required' |
    'failed' | 'offline' | 'private_dns' | 'vpn_conflict' | null;
  website_version?: number | null; website_observed_at?: string | null;
  app_version?: string | null; push_registered?: boolean; needs_sign_in?: boolean;
  version: number; state: 'active' | 'unlinking' | 'revoked';
};
export type InstalledApp = {
  package_name: string; label: string; system: boolean; blockable: boolean; suspended: boolean | null;
  usage_seconds: number | null; updated_at: string; icon_png?: string | null;
  gated?: boolean | null; encountered_at?: string | null;
};
export type Schedule = {
  id: string; name: 'Study' | 'Bedtime'; enabled: boolean; days: number[];
  start: string; end: string; packages: string[];
};
export type Policy = {
  blocked: string[]; web: { mode: 'blocklist' | 'allowlist'; domains: string[] };
  limits: Record<string, number>; timezone: string; schedules: Schedule[];
  kiosk: boolean; overrides: Record<string, string>; temporary?: Record<string, string>;
};
export type Dashboard = {
  device: Device; policy: Policy; apps: InstalledApp[];
  commands: { id: string; version: number; status: string; created_at: string;
    attempt_at?: string | null; accepted_at?: string | null; fetched_at?: string | null; applying_at?: string | null;
    dispatched_at: string | null; acknowledged_at: string | null; reason: string | null; retry_count: number }[];
  requests: { id: string; package_name: string; status: string; created_at: string }[];
  usage: { day: string; package_name: string; usage_seconds: number }[];
  events?: { kind: string; detail: string | null; created_at: string }[];
};

// Enrollment choice and queued requests are never evidence of device authority.
export function protection(device: Device) {
  const { capabilities: caps, management_mode: mode } = device;
  const active = device.state === 'active';
  const paused = mode === 'notification_permission_required' || caps.notifications === false;
  const managed = active && !paused && mode === 'device_owner' && caps.suspend === true;
  const enhanced = active && !paused && mode === 'enhanced' && caps.gate === true &&
    caps.usage === true && caps.overlay === true;
  const label = !active ? (device.state === 'revoked' ? 'Unlinked' : 'Unlinking') :
    paused ? 'Permission required' : managed ? 'Fully Managed' : enhanced ? 'Enhanced' :
    !device.inventory_at ? 'Waiting for sync' : 'Standard';
  return {
    managed, enhanced, paused, label, canRestrict: managed || enhanced,
    currentGate: enhanced && device.gate_version === device.version && Boolean(device.gate_observed_at),
  };
}

export function commandLabel(status: string) {
  switch (status) {
    case 'pending': return 'Requested · pending';
    case 'dispatched': return 'Dispatched · waiting for device';
    case 'applying': return 'Device received policy · applying';
    case 'applied': return 'Policy synchronized';
    case 'offline': return 'Saved · waiting for the phone to reconnect';
    default: return status.replaceAll('_', ' ');
  }
}
export async function deviceRequest<T>(
  action: string, childId: string, deviceId: string | null, body: object = {}, signal?: AbortSignal,
): Promise<T> {
  const query = createClient().rpc('dc_parent', {
    p_action: action, p_child: childId, p_device: deviceId, p_body: body,
  });
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  if (error || data?.error) throw new Error(String(data?.error || error?.message || 'Device request failed.'));
  return data as T;
}

export function when(value: string | null | undefined) {
  return value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Never reported';
}

export function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : minutes ? `${minutes}m` : `${seconds}s`;
}
