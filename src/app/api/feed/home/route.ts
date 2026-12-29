import { NextRequest, NextResponse } from 'next/server';
import { getHomeFeed } from '@/lib/homeFeed';

function intParam(value: string | null, fallback: number) {
  const parsed = parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const headers = { 'Cache-Control': 'private, no-store' };

  try {
    const { feed } = await getHomeFeed({
      page: Math.max(1, intParam(params.get('page'), 1)),
      pageSize: Math.min(50, Math.max(1, intParam(params.get('pageSize'), 20))),
      seed: intParam(params.get('seed'), 42),
      category: params.get('category'),
      cursor: params.get('cursor'),
    });
    return NextResponse.json(feed, { headers });
  } catch (err) {
    const message = err && typeof err === 'object' && 'message' in err ? String(err.message) : 'Failed to fetch home feed';
    return NextResponse.json({ error: message }, { status: 500, headers });
  }
}
