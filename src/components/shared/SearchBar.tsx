'use client';

import Link from 'next/link';
import { ArrowUpRight, Globe2, Loader2, Mic, Search, X, Youtube } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ChannelArtwork } from '@/components/channels/ChannelArtwork';
import { ChannelPreviewCard } from '@/components/channels/ChannelPreviewCard';
import library from '@/components/channels/ChannelLibrary.module.css';
import manager from '@/components/channels/ChannelManager.module.css';
import { useChannelVoiceSearch } from '@/hooks/useChannelVoiceSearch';
import { getChannels } from '@/lib/api/channels';
import { useAuthStore } from '@/store/authStore';
import { useUIStore } from '@/store/uiStore';
import type { Channel, ChannelPreview } from '@/types/content';
import styles from './ChannelSearch.module.css';

export function SearchBar() {
  const openSearch = useUIStore((state) => state.openSearch);
  return <div className={styles.launcher}>
    <button className={styles.launchField} onClick={() => openSearch()} aria-label="Open channel search">
      <span>Search channels</span><Search size={19} aria-hidden="true" />
    </button>
    <button className={styles.mic} aria-label="Search by voice" onClick={() => openSearch(true)}><Mic size={19} /></button>
  </div>;
}

export function ChannelSearchDialog() {
  const open = useUIStore((state) => state.searchOpen);
  const user = useAuthStore((state) => state.user);
  return open ? <SearchDialog key={user?.id ?? 'guest'} /> : null;
}

type Results = { kind: 'youtube'; channels: ChannelPreview[] } | { kind: 'library'; channels: Channel[] };

function SearchDialog() {
  const { closeSearch, searchWithVoice, openAuthModal } = useUIStore();
  const { role, initialized } = useAuthStore();
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [results, setResults] = useState<Results | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const parent = role === 'parent';
  const voice = useChannelVoiceSearch(edit, search);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    if (searchWithVoice) {
      let locale = navigator.language;
      try { locale = localStorage.getItem('channel-voice-language') ?? locale; } catch { /* Use device language. */ }
      voice.start(locale.startsWith('gu') ? 'gu-IN' : 'en-IN');
    } else input.current?.focus();
    return () => { request.current?.abort(); element?.close(); };
    // Open the dialog and honour the initiating gesture once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function edit(value: string) {
    request.current?.abort();
    setQuery(value);
    setResults(null);
    setError('');
    setLoading(false);
    setSubmitted('');
  }

  async function search(value: string) {
    const term = value.trim();
    if (!initialized || !term) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setQuery(term);
    setSubmitted(term);
    setResults(null);
    setLoading(true);
    setError('');
    try {
      let found: Results;
      if (parent) {
        const response = await fetch('/api/channels/search?' + new URLSearchParams({ q: term }), {
          signal: controller.signal, cache: 'no-store',
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'YouTube search is unavailable.');
        found = { kind: 'youtube', channels: data.channels };
      } else {
        const rows = await getChannels();
        found = { kind: 'library', channels: rows.filter((item) => item.is_active &&
          item.title.toLocaleLowerCase().includes(term.toLocaleLowerCase())) };
      }
      if (!controller.signal.aborted) setResults(found);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not search channels. Try again.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function signIn() { closeSearch(); openAuthModal(); }

  return <dialog ref={dialog} className={[styles.dialog, library.library, manager.workspace].join(' ')}
    aria-labelledby="channel-search-title" onCancel={(event) => { event.preventDefault(); closeSearch(); }}
    onClick={(event) => { if (event.target === dialog.current) closeSearch(); }}>
    <div className={styles.surface}>
      <header className={styles.header}>
        <div className={styles.titleRow}>
          <span className={styles.youtube}><Youtube size={22} aria-hidden="true" /></span>
          <h2 id="channel-search-title">{parent ? 'Find a YouTube channel' : 'Search your library'}</h2>
          <button className={styles.icon} onClick={closeSearch} aria-label="Close search"><X size={20} /></button>
        </div>
        <div className={styles.searchRow}>
          <form role="search" className={styles.field} onSubmit={(event) => {
            event.preventDefault(); voice.stop(); void search(query);
          }}>
            <input ref={input} type="search" enterKeyHint="search" aria-label="Channel name" value={query}
              maxLength={120} placeholder="Search channels" onChange={(event) => { voice.stop(); edit(event.target.value); }} />
            {query && <button type="button" aria-label="Clear search" onClick={() => {
              voice.stop(); edit(''); input.current?.focus();
            }}><X size={16} /></button>}
            <button type="submit" className={styles.submit} aria-label="Search channels" disabled={!query.trim() || !initialized}><Search size={19} /></button>
          </form>
          <button className={styles.mic} data-listening={voice.listening} aria-pressed={voice.listening}
            aria-label={voice.listening ? 'Stop listening' : 'Search by voice'} onClick={() => voice.listening ? voice.stop() : voice.start()}><Mic size={20} /></button>
        </div>
        <div className={styles.language}><Globe2 size={14} aria-hidden="true" />
          <label htmlFor="voice-language">Voice language</label>
          <select id="voice-language" value={voice.language} onChange={(event) => voice.chooseLanguage(event.target.value)}>
            <option value="en-IN">English</option><option value="gu-IN">ગુજરાતી</option>
          </select>
        </div>
        {(voice.listening || voice.message) && <p className={styles.voiceStatus} role="status">
          {voice.listening ? (voice.language === 'gu-IN' ? 'સાંભળી રહ્યું છે…' : 'Listening…') : voice.message}
        </p>}
      </header>
      <div className={styles.body} aria-busy={loading}>
        {loading ? <div className={styles.empty} role="status"><Loader2 className={manager.spinning} /><p>Searching for “{submitted}”…</p></div>
          : error ? <div className={styles.empty} role="alert"><p>{error}</p><button className={manager.secondary} onClick={() => search(query)}>Try again</button></div>
          : results?.channels.length === 0 ? <div className={styles.empty} role="status"><Search size={25} />
            <h3>No channels found</h3><p>Try another spelling or the channel’s name.</p>
            {role === 'guest' && <button className={manager.primary} onClick={signIn}>Sign in to search YouTube</button>}
          </div>
          : results?.kind === 'youtube' ? <div className={styles.results}>
            <p className="sr-only" role="status">{results.channels.length} channels found for {submitted}</p>
            {results.channels.map((item, index) => <div key={item.youtube_channel_id}>
              {index < 2 && <h3 className={styles.groupTitle}>{index === 0 ? 'Top match' : 'Related channels'}</h3>}
              <ChannelPreviewCard preview={item} searchResult />
            </div>)}
          </div>
          : results?.kind === 'library' ? <div className={styles.results}><h3 className={styles.groupTitle}>Your channels</h3>
            {results.channels.map((item) => <Link key={item.id} href={'/channels/' + item.id} className={styles.libraryResult} onClick={closeSearch}>
              <ChannelArtwork src={item.thumbnail_url} className={manager.artwork} /><strong>{item.title}</strong><ArrowUpRight size={18} />
            </Link>)}</div>
          : <div className={styles.empty}>
            <span className={styles.emptyIcon}><Search size={28} strokeWidth={1.6} /></span>
            <h3>{parent ? 'Which channel are you looking for?' : 'Find a channel in your library'}</h3>
            <p>{parent ? 'Search by name, then choose a category and add it to your family’s feed.'
              : 'Type a channel name or tap the microphone.'}</p>
            {parent && !query && <button className={styles.suggestion} onClick={() => { voice.stop(); void search('Mr Indian Hacker'); }}>
              <Search size={14} />Mr Indian Hacker<ArrowUpRight size={14} />
            </button>}
            {role === 'guest' && <button className={manager.primary} onClick={signIn}>Sign in to search YouTube</button>}
          </div>}
      </div>
    </div>
  </dialog>;
}
