'use client';

import { useEffect, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, LogIn, LogOut, CirclePlay, Clock } from 'lucide-react';

import { ActivityLoadError, loadActivityDay, reportingZone as zone, type ActivityDay } from '@/lib/activity/loadActivityDay';
import { ActivityVideoCard } from './ActivityVideoCard';
import styles from './Progress.module.css';

const dayFormatter = new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'});
const dayKey = (d: Date) => dayFormatter.format(d);
const clock = new Intl.DateTimeFormat('en-US',{timeZone:zone,hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true});
const selectedDate = new Intl.DateTimeFormat('en-IN', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
const eventStyles = {
  open: LogIn,
  start: CirclePlay,
  close: LogOut,
} as const;
function EventLabel({kind,label,at,date}:{kind:keyof typeof eventStyles;label:string;at:string;date:string}) {
  const Icon = eventStyles[kind];
  const instant = new Date(at);
  const eventDate = dayKey(instant);
  return <p className={styles.eventLabel}>
    <Icon size={15} aria-hidden /><strong>{label}</strong>
    <time dateTime={at}>{eventDate !== date && eventDate + ' · '}{clock.format(instant)}</time>
  </p>;
}
const duration = (s: number) => {
  const seconds = Math.max(0,Math.floor(s));
  const minutes = Math.floor(seconds/60);
  return minutes >= 60 ? Math.floor(minutes/60)+' hr'+(minutes%60 ? ' '+minutes%60+' min' : '') :
    minutes ? minutes+' min' : seconds+' sec';
};
export function DailyActivityCalendar({childId,accessToken}:{childId:string;accessToken:string}) {
  return <Calendar key={JSON.stringify([childId,accessToken])} childId={childId} accessToken={accessToken} />;
}

type CachedDay = { value: ActivityDay; loaded: number };
function Calendar({childId,accessToken}:{childId:string;accessToken:string}) {
  const today = dayKey(new Date());
  const [date,setDate] = useState(today);
  const [month,setMonth] = useState(today.slice(0,7));
  const [daysByDate,setDaysByDate] = useState(() => new Map<string,CachedDay>());
  const [error,setError] = useState('');
  const [retry,setRetry] = useState(0);
  const cached = daysByDate.get(date);
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    setError('');
    const freshFor = date === today ? 15000 : 300000;
    async function refresh() {
      if (busy) return;
      busy = true;
      try {
        const value = await loadActivityDay(childId, date, accessToken, controller.signal);
        if (!controller.signal.aborted) {
          setDaysByDate(previous => {
            const next = new Map(previous);
            next.delete(date);
            next.set(date,{value,loaded:Date.now()});
            if (next.size > 31) next.delete(next.keys().next().value!);
            return next;
          });
          setError('');
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        const failure = cause instanceof ActivityLoadError ? cause :
          new ActivityLoadError('network', 0, 'Could not reach the activity service. Check your connection.');
        console.warn('[DailyActivity]', failure.reason, failure.status);
        setError(failure.message);
      } finally { busy=false; }
    }
    if (!cached || Date.now()-cached.loaded >= freshFor) void refresh();
    const tick=setInterval(()=>{ if (date===dayKey(new Date()) && !document.hidden) void refresh(); },15000);
    return ()=>{controller.abort();clearInterval(tick);};
  },[accessToken,childId,date,cached,today,retry]);
  const data=cached?.value;
  const first=new Date(month+'-01T12:00:00Z');
  const days=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
  function move(n:number) {
    const next=new Date(first);
    next.setUTCMonth(next.getUTCMonth()+n);
    const nextMonth=next.toISOString().slice(0,7);
    setMonth(nextMonth);
    setDate(nextMonth===today.slice(0,7) ? today : nextMonth+'-01');
  }
  function retryDay() {
    setError('');
    setDaysByDate(previous => {
      const next = new Map(previous);
      next.delete(date);
      return next;
    });
    setRetry(n => n + 1);
  }

  return (
    <section aria-label="Daily activity" className={styles.card}>
      <div className={styles.sectionHeading}>
        <h3><CalendarDays size={18} aria-hidden />Daily activity</h3>
      </div>
      <div className={styles.monthBar}>
        <button type="button" aria-label="Previous month" className={styles.iconButton} onClick={() => move(-1)}><ChevronLeft size={17} /></button>
        <strong aria-live="polite">{first.toLocaleDateString('en-IN', { timeZone: zone, month: 'long', year: 'numeric' })}</strong>
        <button type="button" aria-label="Next month" className={styles.iconButton} disabled={month >= today.slice(0, 7)} onClick={() => move(1)}><ChevronRight size={17} /></button>
      </div>
      <div className={styles.dates}>
        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(day => <span key={day}>{day}</span>)}
        {Array.from({ length: first.getUTCDay() }, (_, i) => <span key={'pad' + i} />)}
        {Array.from({ length: days }, (_, i) => {
          const day = month + '-' + String(i + 1).padStart(2, '0');
          return (
            <button type="button" key={day} aria-label={day} aria-pressed={day === date}
              aria-current={day === today ? 'date' : undefined} disabled={day > today} onClick={() => setDate(day)}>
              {i + 1}
            </button>
          );
        })}
      </div>
      <div className={styles.dayDetails}>
        <div className={styles.dayLabel}>
          <h4><time dateTime={date}>{selectedDate.format(new Date(date + 'T12:00:00Z'))}</time></h4>
          <span>India Standard Time</span>
        </div>
        {error ? (
          <div className={styles.notice} role="alert">{error} <button type="button" onClick={retryDay}>Retry</button></div>
        ) : !data ? <p className={styles.notice} role="status">Loading activity…</p> : (
          <>
            {data.tracking_setup_required && <p className={styles.notice}>Visit tracking is awaiting database setup.</p>}
            {data.coverage === 'partial' && <p className={styles.notice}>Visit tracking began during this day.</p>}
            {!data.visits.length && !(data.coverage === 'full' && data.history?.length) && (
              <p className={styles.notice}>
                {data.has_watch_history ? 'Playback was recorded, but visit details are unavailable for this date.' :
                  data.coverage === 'unavailable' ? 'Visit tracking was unavailable on this date.' : 'No visits recorded for this date.'}
              </p>
            )}
            {data.visits.map(visit => (
              <article key={visit.id} aria-label="Visit" className={styles.visit}>
                <EventLabel kind="open" label="Opened" at={visit.opened} date={date} />
                {visit.starts.map(start => (
                  <div key={start.id} className={styles.occurrence}>
                    <EventLabel kind="start" label="Started watching" at={start.at} date={date} />
                    <ActivityVideoCard occurrence={start} />
                  </div>
                ))}
                {visit.closed ? <EventLabel kind="close" label={visit.inferred ? 'Closed (estimated)' : 'Closed'} at={visit.closed} date={date} /> :
                  <p className={styles.notice}>Still open</p>}
                <span className={styles.visitTotal}><Clock size={13} /> Time on website · {duration(visit.seconds)}</span>
              </article>
            ))}
            {data.history?.map(row => (
              <div key={row.id} className={styles.occurrence}>
                <EventLabel kind="start" label="Last watched" at={row.at} date={date} />
                <ActivityVideoCard occurrence={row} />
              </div>
            ))}
            <dl className={styles.totals}>
              {(data.visits.length > 0 || data.coverage !== 'full') && (
                <div>
                  <dt>Time on website</dt>
                  <dd>{data.visits.length ? duration(data.website) : 'Unavailable'}</dd>
                </div>
              )}
              <div><dt>Playback time</dt><dd>{duration(data.playback)}</dd></div>
            </dl>
          </>
        )}
      </div>
    </section>
  );
}
