import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { searchYouTubeChannels } from '@/lib/youtubeChannelSearch';

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.app_metadata.role === 'child') {
    return NextResponse.json({ error: 'Sign in as a parent to discover YouTube channels.' }, { status: user ? 403 : 401 });
  }
  const query = request.nextUrl.searchParams.get('q')?.trim();
  if (!query || query.length > 120) {
    return NextResponse.json({ error: 'Enter a channel name of up to 120 characters.' }, { status: 400 });
  }
  try {
    const results = await searchYouTubeChannels(query);
    if (!results.length) return NextResponse.json({ channels: [] });
    const { data, error } = await supabase.from('channels').select('youtube_channel_id')
      .eq('parent_id', user.id).in('youtube_channel_id', results.map((item) => item.youtube_channel_id));
    if (error) return NextResponse.json({ error: 'Your library could not be checked. Please try again.' }, { status: 503 });
    const added = new Set(data.map((row) => row.youtube_channel_id));
    return NextResponse.json({ channels: results.map((item) => ({ ...item, already_added: added.has(item.youtube_channel_id) })) },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error && error.message !== 'fetch failed' ? error.message : 'YouTube could not be reached. Try again.' }, { status: 502 });
  }
}
