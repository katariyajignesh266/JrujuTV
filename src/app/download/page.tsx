import type { Metadata } from 'next';
import { PageShell } from '@/components/layout/PageShell';
import { KidsAppDownload } from '@/components/download/KidsAppDownload';

export const metadata: Metadata = {
  title: 'JrujuTV Kids for Android · JrujuTV',
  description:
    'Download the JrujuTV Kids Android companion app and follow the guided setup to link a child device with parental controls.',
};

export default function KidsAppDownloadPage() {
  return (
    <PageShell>
      <KidsAppDownload setupHref="/auth/login?role=child" />
    </PageShell>
  );
}
