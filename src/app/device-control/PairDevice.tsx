'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, Languages, ShieldCheck, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { FamilyDialog } from '@/components/shared/FamilyDialog';
import { kidsRelease, managedProvisioningQr } from '@/constants/kidsRelease';
import { ROUTES } from '@/constants/nav';
import { deviceRequest, type Child } from './device-data';
import styles from './DeviceControl.module.css';

type Mode = 'enhanced' | 'standard' | 'managed';
type Invitation = { session_id: string; code: string; expires_at: string; recovery_code: string; setup_mode?: Mode };
type Progress = { status: 'waiting' | 'linked' | 'cancelled' | 'expired' | 'superseded'; device_id: string | null };

export function PairDevice({ child, close }: { child: Child; close: (deviceId?: string) => void }) {
  const [gu, setGu] = useState(false);
  const [mode, setMode] = useState<Mode>('enhanced');
  const [consent, setConsent] = useState(false);
  const [dedicated, setDedicated] = useState(false);
  const [pair, setPair] = useState<Invitation | null>(null);
  const [saved, setSaved] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [delayed, setDelayed] = useState(false);
  const [copied, setCopied] = useState(false);
  const managed = mode === 'managed';
  const ready = consent && (!managed || (dedicated && kidsRelease.managedReady));
  const waiting = progress?.status === 'waiting';
  const linked = progress?.status === 'linked';
  const seconds = pair ? Math.max(0, Math.ceil((Date.parse(pair.expires_at) - now) / 1000)) : 0;
  const t = (en: string, gujarati: string) => gu ? gujarati : en;
  const options = [
    ['enhanced', 'Enhanced Family Protection', t('Automatically sync family rules and show a restriction screen on selected apps. Android controls permissions and background activity.', 'પરિવારના નિયમો આપમેળે અપડેટ થાય છે અને પસંદ કરેલી ઍપ પર પ્રતિબંધની સ્ક્રીન દેખાય છે. પરવાનગીઓ અને બૅકગ્રાઉન્ડ સેવા Android નિયંત્રિત કરે છે.')],
    ['standard', 'Standard Family Protection', t('Share visible apps. Optional Usage Access adds screen time and reminders. Apps stay available.', 'દેખાતી ઍપની યાદી શેર થાય છે. Usage Access આપવાથી સ્ક્રીન ટાઇમ અને રિમાઇન્ડર મળે છે. ઍપ ચાલુ રહે છે.')],
    ['managed', 'Fully Managed Protection', t('Optional Android app suspension on supported dedicated phones. Only for a new or already empty phone at the welcome screen. A separate system reset erases personal data. Never reset an existing phone for this.', 'સુસંગત ખાસ ફોન માટે વૈકલ્પિક Android પ્રતિબંધ. ફક્ત સ્વાગત સ્ક્રીન પરના નવા કે પહેલેથી ખાલી ફોન માટે. અલગથી રીસેટ કરવાથી બધો ડેટા મટી જાય છે. આ માટે ચાલુ ફોન રીસેટ કરશો નહીં.')],
  ] as const;

  useEffect(() => {
    if (!pair || !waiting) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll(session: Invitation) {
      if (abort.signal.aborted) return;
      if (!document.hidden) {
        try {
          const result = await deviceRequest<Progress>('pair_status', child.id, null, { session_id: session.session_id }, abort.signal);
          if (abort.signal.aborted) return;
          setProgress(result); setDelayed(false);
          if (result.status !== 'waiting') return;
        } catch {
          if (abort.signal.aborted) return;
          setDelayed(true);
        }
      }
      timer = setTimeout(poll, 8000, session);
    }
    void poll(pair);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(clock); clearTimeout(timer); abort.abort(); };
  }, [child.id, pair, waiting]);

  async function submit(cancel = false) {
    if (busy || !ready) return;
    setBusy(true); setError('');
    try {
      if (cancel && pair) {
        await deviceRequest('cancel_pair', child.id, null, { session_id: pair.session_id });
        close();
        return;
      }
      const next = await deviceRequest<Invitation>('pair', child.id, null, { mode });
      if (!next.session_id || !(managed ? /^[A-F0-9]{64}$/ : /^[A-F0-9]{12}$/).test(next.code) ||
          !/^[A-F0-9]{32}$/.test(next.recovery_code) || !Number.isFinite(Date.parse(next.expires_at))) {
        throw new Error(t('Pairing is unavailable. Update Device Control before continuing.', 'પેરિંગ ઉપલબ્ધ નથી. પહેલાં Device Control અપડેટ કરો.'));
      }
      setPair(next); setProgress({ status: 'waiting', device_id: null });
      setNow(Date.now()); setCopied(false); setSaved(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Pairing request failed.', 'પેરિંગ માટેની વિનંતી નિષ્ફળ ગઈ.'));
    } finally { setBusy(false); }
  }

  function dismiss() {
    if (!busy) close(progress?.device_id ?? undefined);
  }
  const qr = pair && saved && waiting && seconds > 0
    ? managed ? managedProvisioningQr(pair.code) : 'JRUJUTV:PAIR:1:' + pair.code : null;
  return <FamilyDialog labelledBy="link-title" onClose={dismiss}>
    <div className={styles.modal} lang={gu ? 'gu' : 'en'}>
      <header><h2 id="link-title">{t('Link a device for ', 'ફોન લિંક કરો · ')}{child.display_name}</h2>
        <button aria-label={t('Close dialog', 'બંધ કરો')} onClick={dismiss}><X size={20} /></button></header>
      <div className={styles.row}>
        <span className={styles.step}>{t('Step', 'પગલું')} {linked ? 4 : !pair ? 1 : saved ? 3 : 2} / 4</span>
        <button onClick={() => setGu(!gu)} lang={gu ? 'en' : 'gu'}><Languages size={16} />{gu ? 'English' : 'ગુજરાતી'}</button>
      </div>
      {!pair && <>
        <p>{t('Keep your apps, accounts and files. Standard and Enhanced work on existing Android 9+ phones without a reset.', 'તમારી ઍપ, એકાઉન્ટ અને ફાઇલો યથાવત્ રહે છે. Standard અને Enhanced માટે હાલના Android 9+ ફોનને રીસેટ કરવાની જરૂર નથી.')}</p>
        <fieldset className={styles.modes}>
          <legend>{t('Choose a setup guide', 'સેટઅપ પસંદ કરો')}</legend>
          {options.map(([id, name, copy]) => <label key={id} data-selected={mode === id}>
            <input type="radio" name="setup" value={id} checked={mode === id} disabled={busy}
              onChange={() => { setMode(id); setConsent(false); setDedicated(false); setError(''); }} />
            <span><strong>{name}</strong><small>{copy}</small></span>
          </label>)}
        </fieldset>
        {managed ? <>
          <p>{t('Use Android Setup Wizard only. Enrollment gives Android management authority. Android may offer a reset on failure. Unlinking releases our policies and may leave that authority in place.', 'ફક્ત Android Setup Wizard વાપરો. Android વહીવટની સત્તા આપે છે. નિષ્ફળતા વખતે Android રીસેટ સૂચવી શકે છે. અનલિંક પછી નિયમો હટે છે પણ આ સત્તા રહી શકે છે.')}</p>
          {kidsRelease.managedReady ? <label className={styles.check}><input type="checkbox" checked={dedicated} onChange={e => setDedicated(e.target.checked)} />
            {t('This is a new, empty family-owned device that supports managed QR setup.', 'આ નવો, ખાલી અને પરિવારની માલિકીનો ફોન છે જે મેનેજ્ડ QR સેટઅપ સ્વીકારે છે.')}</label> :
            <p className={styles.notice}>{t('Unavailable until a compatible signed release is verified. Choose a personal phone guide instead.', 'સુસંગત રિલીઝ ચકાસાય ત્યાં સુધી ઉપલબ્ધ નથી. વ્યક્તિગત ફોનનો વિકલ્પ પસંદ કરો.')}</p>}
        </> : <>
          <a className={styles.guideLink} href={ROUTES.kidsDownload} target="_blank" rel="noreferrer">{t(`Download JrujuTV Kids ${kidsRelease.version} & read the privacy policy`, `JrujuTV Kids ${kidsRelease.version} ડાઉનલોડ કરો અને ગોપનીયતા નીતિ વાંચો`)}</a>
          <p>{t('On supported Kids versions, choose Website protection after linking. Approve the local VPN together to filter Android DNS in other browsers and apps. It uses the phone’s VPN slot and shares protection status, without sharing browsing history.',
            'સુસંગત Kids વર્ઝનમાં ફોન લિંક કર્યા પછી Website protection પસંદ કરો. અન્ય બ્રાઉઝર અને ઍપમાં Android DNS ફિલ્ટર કરવા બાળક સાથે સ્થાનિક VPN મંજૂર કરો. આ ફોનનું VPN વાપરે છે અને સુરક્ષાની સ્થિતિ શેર કરે છે. બ્રાઉઝિંગ ઇતિહાસ શેર થતો નથી.')}</p>
          {kidsRelease.versionCode < 2 && <p className={styles.notice}>{t('The current download supports manual pairing and limited reporting. Enhanced features and pairing by QR require the updated app. Install updates over your existing app.', 'હાલની ડાઉનલોડમાં કોડ વડે પેરિંગ અને મર્યાદિત રિપોર્ટ મળે છે. Enhanced અને QR પેરિંગ માટે અપડેટ જરૂરી છે. હાલની ઍપ ઉપર જ અપડેટ ઇન્સ્ટોલ કરો.')}</p>}
          {mode === 'enhanced' && <p>{t('In Kids, approve notifications, Usage Access and Display over other apps together. Enhanced starts automatically, keeps a visible notification and shares daily app times. Android can limit background work or revoke access.', 'Kidsમાં બાળક સાથે Notifications, Usage Access અને Display over other apps મંજૂર કરો. Enhanced આપમેળે શરૂ થાય છે, સૂચના દેખાય છે અને રોજનો ઍપ વપરાશ શેર થાય છે. Android બૅકગ્રાઉન્ડ સેવા કે પરવાનગી મર્યાદિત કરી શકે છે.')}</p>}
        </>}
        <p>{t('With your child, review the shared data. You can see device details, visible apps, permissions, access requests, restriction encounters and optional app usage totals. Messages and files stay private. A new code replaces any earlier invitation.', 'બાળક સાથે શેર થતી માહિતી વાંચો. તમે ફોનની વિગતો, ઍપ, પરવાનગી, વિનંતી, પ્રતિબંધ દેખાયાની માહિતી અને વૈકલ્પિક વપરાશ જોઈ શકશો. સંદેશા અને ફાઇલો ખાનગી રહેશે. નવો કોડ જૂની આમંત્રણ કડી રદ કરશે.')}</p>
        <label className={styles.check}><input type="checkbox" checked={consent} disabled={busy} onChange={e => setConsent(e.target.checked)} />
          {t('I am the authorized guardian and approve this link and data sharing.', 'હું અધિકૃત વાલી છું અને આ જોડાણ તથા માહિતી શેર કરવાની મંજૂરી આપું છું.')}</label>
      </>}
      {pair && waiting && mode === 'enhanced' && pair.setup_mode !== mode && <p role="alert">{t('This server only supports ordinary pairing. Update Device Control for automatic Enhanced setup.', 'આ સર્વર પર ફક્ત સામાન્ય પેરિંગ ઉપલબ્ધ છે. આપમેળે Enhanced સેટઅપ માટે Device Control અપડેટ કરો.')}</p>}
      {pair && waiting && seconds > 0 && !saved && <>
        <p>{t('Save this guardian recovery code privately. Use Parent recovery in JrujuTV Kids to remove restrictions offline.', 'આ રિકવરી કોડ ખાનગી રીતે સાચવો. ઑફલાઇન પ્રતિબંધ હટાવવા JrujuTV Kids માં Parent recovery ખોલો.')}</p>
        <div className={styles.code}><strong>{pair.recovery_code.match(/.{1,4}/g)?.join('-')}</strong></div>
        <label className={styles.check}><input type="checkbox" checked={saved} onChange={e => setSaved(e.target.checked)} />
          {t('I have saved the guardian recovery code.', 'મેં વાલીનો રિકવરી કોડ સાચવ્યો છે.')}</label>
      </>}
      {pair && waiting && seconds > 0 && saved && <>
        {managed ? <p>{t('On the empty phone, use Android’s QR setup at the welcome screen. Follow the system prompts, open JrujuTV Kids and sign in as the selected child. If the link expires, use a fresh ordinary pairing code in the app.', 'ખાલી ફોનની સ્વાગત સ્ક્રીન પર Android QR સેટઅપ વાપરો. સૂચનાઓ અનુસરો, JrujuTV Kids ખોલો અને પસંદ કરેલા બાળક તરીકે સાઇન ઇન કરો. સમય પૂરો થાય તો ઍપમાં નવો સામાન્ય પેરિંગ કોડ વાપરો.')}</p> : <>
          <p>{t('Open JrujuTV Kids, enter the child’s sign-in details and this code, or scan here from the app. Approve the link together and allow notifications. This code only links your account.', 'JrujuTV Kids ખોલીને બાળકની વિગતો અને કોડ દાખલ કરો અથવા ઍપથી સ્કૅન કરો. સાથે મળીને જોડાણ અને નોટિફિકેશન મંજૂર કરો. આ કોડ ફક્ત એકાઉન્ટ લિંક કરે છે.')}</p>
          <div className={styles.code}><strong>{pair.code}</strong>
            <button aria-label={t('Copy pairing code', 'કોડ કૉપી કરો')} onClick={async () => {
              try { await navigator.clipboard.writeText(pair.code); setCopied(true); } catch { setError(t('Enter the code by hand.', 'કોડ જાતે દાખલ કરો.')); }
            }}>{copied ? <Check size={18} /> : <Copy size={18} />}</button>
          </div>
        </>}
        {qr ? <QRCodeSVG value={qr} className={styles.qr} size={managed ? 376 : 220} level="M" marginSize={4} role="img"
          title={managed ? 'Android Setup Wizard enrollment' : 'One-time account pairing'} /> :
          <p role="alert">{t('Enrollment is unavailable. Revoke this invitation.', 'નોંધણી ઉપલબ્ધ નથી. આમંત્રણ રદ કરો.')}</p>}
        <small>{t('Waiting for pairing · expires in', 'પેરિંગ બાકી · બાકી સમય')} {Math.floor(seconds / 60)}m {seconds % 60}s</small>
        {delayed && <p role="status">{t('Reconnecting to check pairing…', 'પેરિંગ ચકાસવા ફરી કનેક્ટ થઈ રહ્યું છે…')}</p>}
      </>}
      {linked && <p role="status" className={styles.notice}><ShieldCheck size={20} />
        {t('Device linked. Open Device settings to check which permissions and protections the phone has reported.', 'ફોન લિંક થયો. પરવાનગી અને સુરક્ષા સ્થિતિ જોવા Device settings ખોલો.')}</p>}
      {pair && !linked && (!waiting || !seconds) && <p role="status">{t('This invitation expired or was revoked. Check linked devices before generating a new code.', 'આ આમંત્રણનો સમય પૂરો થયો છે અથવા તે રદ થયું છે. નવો કોડ બનાવતાં પહેલાં લિંક થયેલા ફોન તપાસો.')}</p>}
      {error && <p role="alert">{error} {error.includes('Sign in again') && <a className={styles.guideLink} href={ROUTES.authLogin}>{t('Parent sign-in', 'વાલી સાઇન ઇન')}</a>}</p>}
      {waiting && seconds > 0 && <small>{t('Closing hides the code. Revoke it to stop pairing before it expires.', 'બંધ કરવાથી કોડ છુપાય છે. સમય પહેલાં પેરિંગ રોકવા કોડ રદ કરો.')}</small>}
      <div className={styles.buttons}>
        {!linked && (waiting && seconds > 0 ?
          <button disabled={busy} onClick={() => submit(true)}>{t('Revoke code', 'કોડ રદ કરો')}</button> :
          <button className={styles.primary} disabled={!ready || busy} onClick={() => submit()}>{managed ? t('Create enrollment QR', 'નોંધણી QR બનાવો') : t('Generate pairing code', 'પેરિંગ કોડ બનાવો')}</button>)}
        <button disabled={busy} onClick={dismiss}>{linked ? t('View device', 'ફોન જુઓ') : t('Close', 'બંધ કરો')}</button>
      </div>
    </div>
  </FamilyDialog>;
}
