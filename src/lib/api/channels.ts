// src/lib/api/channels.ts
import { createClient } from '@/lib/supabase/client';
import { Channel, ChannelPreview, Video } from '@/types/content';

export async function fetchChannelDetails(url: string): Promise<ChannelPreview> {
  const supabase = createClient();
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;

  if (!token) {
    throw new Error('You must be logged in as a parent to manage channels.');
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

  // Try direct Edge function first
  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/fetch-channel-details`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ url }),
    });

    const data = await res.json();
    if (res.ok) {
      return data as ChannelPreview;
    }
    // If edge function returned specific error message
    if (data?.error && !data.error.includes('fetch') && !data.error.includes('Failed to send')) {
      throw new Error(data.error);
    }
  } catch (err: any) {
    // If not a network/unavailable error, rethrow
    if (err.message && !err.message.includes('fetch') && !err.message.includes('network')) {
      throw err;
    }
  }

  // Fallback to internal Next.js API route if Edge Function is offline or local
  const localRes = await fetch('/api/channels/fetch-details', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ url }),
  });

  const localData = await localRes.json();
  if (!localRes.ok) {
    throw new Error(localData.error || 'Failed to fetch YouTube channel details');
  }

  return localData as ChannelPreview;
}

export class ChannelAlreadyAddedError extends Error {}

export async function addChannel(preview: ChannelPreview, category = 'All'): Promise<Channel> {
  const response = await fetch('/api/channels/add', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...preview, category_name: category }),
  });
  const data = await response.json();
  if (response.status === 409) throw new ChannelAlreadyAddedError('Already added');
  if (!response.ok) throw new Error(data.error || 'Failed to add channel.');
  return data.channel;
}

export async function syncChannel(
  channelId: string,
  isIncrementalRefresh = false,
): Promise<{
  complete: boolean;
  syncedVideoCount?: number;
  totalVideoCount?: number;
  shortsCount?: number;
}> {
  const body = { channelId, isIncrementalRefresh };
  const response = await fetch('/api/channels/sync', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).catch(() => null);
  if (response) {
    const data = await response.json();
    if (response.ok) return data;
    if (data.code !== 'WORKER_UNAVAILABLE') throw new Error(data.error || 'Could not sync channel.');
  }
  // Installations with the YouTube key only in Supabase use their Edge worker.
  const { data, error } = await createClient().functions.invoke('sync-channel', { body });
  if (error || !data?.success) throw new Error('Could not sync channel.');
  return data;
}

export async function getChannels(parentId?: string): Promise<Channel[]> {
  const supabase = createClient();
  let query = supabase.from('channels').select('*').order('created_at', { ascending: false });
  if (parentId) query = query.eq('parent_id', parentId);
  const { data, error } = await query;

  if (error) {
    throw error;
  }

  return (data || []).map((ch: any) => ({
    ...ch,
    name: ch.title,
    avatarUrl: ch.thumbnail_url,
  }));
}

export async function toggleChannelActive(channelId: string, isActive: boolean): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from('channels')
    .update({ is_active: isActive })
    .eq('id', channelId);

  if (error) throw error;
}

export async function deleteChannel(channelId: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from('channels')
    .delete()
    .eq('id', channelId);

  if (error) throw error;
}

export async function updateChannelShortsSettings(
  channelId: string,
  shortsEnabled: boolean,
  shortsLimit: number | null
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.rpc('update_channel_shorts_settings', {
    p_channel_id: channelId,
    p_shorts_enabled: shortsEnabled,
    p_shorts_limit: shortsLimit,
  });

  if (error) {
    const { error: directErr } = await supabase
      .from('channels')
      .update({
        shorts_enabled: shortsEnabled,
        shorts_limit: shortsLimit,
      })
      .eq('id', channelId);
    if (directErr) throw directErr;
  }
}
