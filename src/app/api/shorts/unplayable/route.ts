import { NextRequest, NextResponse } from 'next/server';

// Older players still report failures here. Availability can depend on the
// viewer's region or embedding origin. Only the server recheck job can update
// catalog-wide availability from YouTube's metadata.
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body.videoId !== 'string' || !body.videoId) {
    return NextResponse.json({ error: 'videoId is required' }, { status: 400 });
  }
  return NextResponse.json({ success: true, sessionOnly: true, videoId: body.videoId });
}
