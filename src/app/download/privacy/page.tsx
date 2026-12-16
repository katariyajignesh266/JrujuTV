import { PageShell } from '@/components/layout/PageShell';
import { PrivacyPolicy } from '../DownloadActions';
import styles from '../Download.module.css';

export const metadata = { title: 'JrujuTV Kids privacy and terms' };

export default function KidsPrivacyPage() {
  return (
    <PageShell className={styles.shell}>
      <PrivacyPolicy standalone />
    </PageShell>
  );
}
