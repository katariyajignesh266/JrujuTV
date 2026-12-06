import { createClient } from '@/lib/supabase/client';

export type Child = { id: string; display_name: string };
export type Device = {
  id: string; child_id: string; name: string; manufacturer: string; model: string;
  android_version: string; management_mode: string; last_seen: string | null; inventory_at: string | null;
  capabilities: { suspend?: boolean; usage?: boolean; schedules?: boolean; web?: boolean; kiosk?: boolean };
  version: number; state: 'active' | 'unlinking' | 'revoked';
};
export type InstalledApp = {
  package_name: string; label: string; system: boolean; blockable: boolean; suspended: boolean | null;
  usage_seconds: number | null; updated_at: string; icon_png?: string | null;
};
export type Schedule = {
  id: string; name: 'Study' | 'Bedtime'; enabled: boolean; days: number[];
  start: string; end: string; packages: string[];
};
export type Policy = {
  blocked: string[]; web: { mode: 'blocklist' | 'allowlist'; domains: string[] };
  limits: Record<string, number>; timezone: string; schedules: Schedule[];
  kiosk: boolean; overrides: Record<string, string>;
};
export type Dashboard = {
  device: Device; policy: Policy; apps: InstalledApp[];
  commands: { id: string; version: number; status: string; created_at: string;
    dispatched_at: string | null; acknowledged_at: string | null; reason: string | null; retry_count: number }[];
  requests: { id: string; package_name: string; status: string; created_at: string }[];
  usage: { day: string; package_name: string; usage_seconds: number }[];
};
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

export function when(value: string | null) {
  return value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Never reported';
}

export function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : minutes ? `${minutes}m` : `${seconds}s`;
}
