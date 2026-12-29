import { PageShell } from '@/components/layout/PageShell';
import { PendingDashboard } from './DeviceShell';
import styles from './DeviceControl.module.css';

export default function Loading() {
  return <PageShell className={styles.shell}><PendingDashboard /></PageShell>;
}
