import { kidsRelease } from '@/constants/kidsRelease';

export function GET() {
  return Response.json(kidsRelease, {
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}
