'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChannelAlreadyAddedError, addChannel, getChannels } from '@/lib/api/channels';
import { suggestedCategories } from '@/lib/channelCategories';
import { createClient } from '@/lib/supabase/client';
import { useAuthStore } from '@/store/authStore';
import type { Channel, ChannelPreview } from '@/types/content';
import { useChannelImports } from './useChannelImports';

const emptyChannels: Channel[] = [];
const ParentChannels = createContext<ReturnType<typeof useLibrary> | null>(null);

function useLibrary(parentId: string) {
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [savedNames, setSavedNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [categoryError, setCategoryError] = useState(false);
  const version = useRef(0);
  const active = useRef(false);
  const reading = useRef(false);

  const reload = useCallback(async () => {
    const request = ++version.current;
    reading.current = true;
    setLoading(true);
    setLoadError(false);
    try {
      const rows = await getChannels(parentId);
      if (active.current && request === version.current) setChannels(rows);
    } catch {
      if (active.current && request === version.current) setLoadError(true);
    } finally {
      if (active.current && request === version.current) {
        reading.current = false;
        setLoading(false);
      }
    }
  }, [parentId]);

  const loadCategories = useCallback(async () => {
    const { data, error } = await createClient().from('channel_categories').select('name').eq('parent_id', parentId);
    if (!active.current) return;
    setCategoryError(Boolean(error));
    if (data) setSavedNames((names) => [...new Set([...names, ...data.map((row) => String(row.name))])]);
  }, [parentId]);

  useEffect(() => {
    active.current = true;
    void reload();
    void loadCategories();
    return () => { active.current = false; };
  }, [reload, loadCategories]);

  const imports = useChannelImports(channels ?? emptyChannels, reload);
  const categories = [...new Set([...suggestedCategories, ...savedNames,
    ...(channels ?? []).flatMap((channel) => channel.category_name ? [channel.category_name] : [])])];

  function updateList(change: (rows: Channel[]) => Channel[]) {
    if (!active.current) return;
    setChannels((rows) => change(rows ?? []));
    if (reading.current || channels === null || loadError) void reload();
    window.dispatchEvent(new Event('channel-library-changed'));
  }

  async function add(preview: ChannelPreview, category: string) {
    try {
      const channel = await addChannel(preview, category);
      if (active.current) {
        if (channel.category_name) {
          const name = channel.category_name;
          setSavedNames((names) => names.includes(name) ? names : [...names, name]);
        }
        updateList((rows) => [channel, ...rows.filter((row) => row.id !== channel.id)]);
      }
      return channel;
    } catch (error) {
      if (active.current && error instanceof ChannelAlreadyAddedError) void reload();
      throw error;
    }
  }
  return { channels, loading, loadError, reload, categories, categoryError, loadCategories, updateList, imports, add };
}

function ParentLibrary({ parentId, children }: { parentId: string; children: ReactNode }) {
  return <ParentChannels.Provider value={useLibrary(parentId)}>{children}</ParentChannels.Provider>;
}

export function ParentChannelsProvider({ children }: { children: ReactNode }) {
  const { user, role } = useAuthStore();
  return role === 'parent' && user ? <ParentLibrary key={user.id} parentId={user.id}>{children}</ParentLibrary> : children;
}

export function useParentChannels() {
  const value = useContext(ParentChannels);
  if (!value) throw new Error('Parent channel controls require a parent session.');
  return value;
}

export function useParentChannelCount() {
  return useContext(ParentChannels)?.channels?.length ?? null;
}

export function useParentChannelImports() {
  return useContext(ParentChannels)?.imports;
}
