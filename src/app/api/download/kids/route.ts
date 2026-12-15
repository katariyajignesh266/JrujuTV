import { kidsRelease } from '@/constants/kidsRelease';

export function GET() {
  return new Response(null, {
    status: 302,
    headers: {
      Location: kidsRelease.apkUrl,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
