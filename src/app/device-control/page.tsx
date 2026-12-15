import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { PageShell } from '@/components/layout/PageShell';
import { ROUTES } from '@/constants/nav';
import { DeviceControl, PageUnavailable } from './DeviceControl';
import styles from './DeviceControl.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Device Control · JruJu TV', robots: { index: false } };

export default async function DeviceControlPage() {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) redirect('/auth/login');
  if (user.app_metadata.role === 'child') redirect(ROUTES.kidsDownload);

  const [profile, membership, children] = await Promise.all([
    client.from('profiles').select('id').eq('id', user.id).maybeSingle(),
    client.from('children').select('id').eq('id', user.id).maybeSingle(),
    client.from('children').select('id,display_name').eq('parent_id', user.id).order('created_at'),
  ]);
  if (profile.error || membership.error || children.error) {
    return <PageShell className={styles.shell}><PageUnavailable /></PageShell>;
  }
  if (membership.data) redirect(ROUTES.kidsDownload);
  if (!profile.data) redirect('/profile');
  return (
    <PageShell className={styles.shell}>
      <DeviceControl key={user.id} parentId={user.id} childrenList={children.data ?? []} />
    </PageShell>
  );
}
