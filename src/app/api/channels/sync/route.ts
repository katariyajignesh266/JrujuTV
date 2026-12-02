import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { importChannelUploads } from '@/lib/channelImport';

export async function POST(req: NextRequest) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (user.app_metadata.role === 'child') return NextResponse.json({ error: 'A parent account is required.' }, { status: 403 });
  if (!process.env.YOUTUBE_API_KEY) {
    return NextResponse.json({ error: 'YouTube import is unavailable.', code: 'WORKER_UNAVAILABLE' }, { status: 503 });
  }
  try {
    const { channelId, isIncrementalRefresh } = await req.json();
    if (!channelId) return NextResponse.json({ error: 'Channel ID is required.' }, { status: 400 });
    const { data: channel, error } = await db.from('channels').select('*')
      .eq('id', channelId).eq('parent_id', user.id).maybeSingle();
    if (error) throw error;
    if (!channel) return NextResponse.json({ error: 'Channel not found.' }, { status: 404 });
    const updated = await importChannelUploads(db, channel, isIncrementalRefresh ? 'refresh' : 'continue');
    return NextResponse.json({
      success: true, complete: updated.sync_status === 'complete',
      syncedVideoCount: updated.synced_video_count, totalVideoCount: updated.total_video_count,
      shortsCount: updated.shorts_total_count,
    });
  } catch {
    return NextResponse.json({ error: 'Could not sync this batch. Your import progress is saved.' }, { status: 502 });
  }
}
