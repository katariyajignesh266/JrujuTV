'use client';

import { useEffect, useRef, useState } from 'react';

interface SpeechResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<SpeechResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

export function useChannelVoiceSearch(onText: (text: string) => void, onFinal: (text: string) => void) {
  const [language, setLanguage] = useState('en-IN');
  const [listening, setListening] = useState(false);
  const [message, setMessage] = useState('');
  const active = useRef<Recognition | null>(null);
  useEffect(() => {
    try {
      const saved = localStorage.getItem('channel-voice-language') ?? navigator.language;
      setLanguage(saved.startsWith('gu') ? 'gu-IN' : 'en-IN');
    } catch { /* Use English when browser storage is unavailable. */ }
    return () => { const session = active.current; active.current = null; session?.abort(); };
  }, []);

  function stop() {
    const session = active.current;
    active.current = null;
    session?.abort();
    setListening(false);
    setMessage('');
  }

  function start(locale = language) {
    stop();
    const api = window as SpeechWindow;
    const Engine = api.SpeechRecognition ?? api.webkitSpeechRecognition;
    if (!Engine) {
      setMessage('This browser doesn’t support voice search. Type a channel name or use your keyboard microphone.');
      return;
    }
    const session = new Engine();
    active.current = session;
    session.lang = locale;
    session.interimResults = true;
    session.onresult = ({ results }) => {
      if (active.current !== session || !results.length) return;
      const text = Array.from(results, (part) => part[0].transcript).join(' ').trim().slice(0, 120);
      if (!text) return;
      onText(text);
      if (results[results.length - 1].isFinal) {
        stop();
        onFinal(text);
      }
    };
    session.onerror = ({ error }) => {
      if (active.current !== session) return;
      setListening(false);
      const messages: Record<string, string> = {
        'not-allowed': 'Microphone access was denied. Allow microphone access or type your search.',
        'audio-capture': 'No microphone is available. Type your search or connect a microphone.',
        'no-speech': 'No speech was heard. Tap the microphone to try again.',
        'language-not-supported': 'This speech service doesn’t support the selected language. You can still type it.',
      };
      setMessage(messages[error] ?? 'Voice search is unavailable. Try again or type a channel name.');
    };
    session.onend = () => {
      if (active.current === session) { active.current = null; setListening(false); }
    };
    try { session.start(); setListening(true); }
    catch { stop(); setMessage('Couldn’t start the microphone. Tap it to try again.'); }
  }

  function chooseLanguage(value: string) {
    setLanguage(value);
    try { localStorage.setItem('channel-voice-language', value); } catch { /* Preference is optional. */ }
    if (listening) start(value);
  }
  return { start, stop, listening, message, language, chooseLanguage };
}
