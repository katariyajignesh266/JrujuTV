import { Suspense } from 'react';
import { HomeFeed } from '@/components/video/HomeFeed';
import { PageShell } from '@/components/layout/PageShell';
import { VideoCardSkeleton } from '@/components/cards/VideoCard';
import { getHomeFeed } from '@/lib/homeFeed';

export const dynamic = 'force-dynamic';

async function FirstPage() {
  try {
    const initial = await getHomeFeed({ seed: Date.now(), page: 1, pageSize: 20 });
    return <HomeFeed initial={initial} />;
  } catch (error) {
    console.error('Could not load the initial home feed', error);
    // The client can retry the regular feed endpoint if the first read fails.
    return <HomeFeed initial={null} />;
  }
}

export default function HomePage() {
  return (
    <>
      <link rel="preconnect" href="https://i.ytimg.com" />
      <Suspense fallback={
        <PageShell>
          <div aria-label="Loading videos" aria-busy="true" className="mt-16 grid grid-cols-1 gap-5 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            <VideoCardSkeleton count={5} />
          </div>
        </PageShell>
      }>
        <FirstPage />
      </Suspense>
    </>
  );
}
