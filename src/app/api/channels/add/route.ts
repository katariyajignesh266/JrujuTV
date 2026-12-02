// src/app/api/channels/add/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { categoryLabel, maxCategoryLength } from '@/lib/channelCategories';

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (user.app_metadata.role === 'child') {
      return NextResponse.json({ error: 'A parent account is required to add channels.' }, { status: 403 });
    }

    const body = await req.json();
    const {
      youtube_channel_id,
      title,
      thumbnail_url,
      subscriber_count = 0,
      video_count = 0,
      uploads_playlist_id,
    } = body;

    const category = body.category_name === undefined ? 'All' :
      typeof body.category_name === 'string' ? categoryLabel(body.category_name) : '';
    if (!category || category.length > maxCategoryLength) {
      return NextResponse.json({ error: 'Enter a category of up to 48 characters.' }, { status: 400 });
    }

    if (!youtube_channel_id || !title || !uploads_playlist_id) {
      return NextResponse.json({ error: 'Missing required channel information' }, { status: 400 });
    }

    // Insert channel
    const { data: channel, error: insertError } = await supabase
      .from('channels')
      .insert({
        parent_id: user.id,
        youtube_channel_id,
        title,
        thumbnail_url,
        subscriber_count,
        video_count,
        uploads_playlist_id,
        is_active: true,
        ...(category !== 'All' && { category_name: category }),
        total_video_count: video_count,
      })
      .select()
      .single();

    if (insertError) {
      if (insertError.code === '23505') {
        return NextResponse.json({ error: 'Channel already added' }, { status: 409 });
      }
      return NextResponse.json({ error: insertError.message }, { status: 500 });
    }

    // The shared import queue resumes from this row on any parent screen.
    return NextResponse.json({ success: true, channel, syncStatus: 'pending', videosSynced: 0 }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to add channel' }, { status: 500 });
  }
}
