'use client';

import { useState } from 'react';
import { ChevronDown, KeyRound, Languages, Link2, Smartphone } from 'lucide-react';
import { kidsRelease } from '@/constants/kidsRelease';
import { useAuthStore } from '@/store/authStore';
import { createClient } from '@/lib/supabase/client';
import styles from './Download.module.css';

const icons = [Smartphone, KeyRound, Link2];

const guides = {
  en: {
    title: 'Installation guide',
    intro: 'Install with your parent on your current Android phone. No reset, computer or account removal is needed.',
    step: 'Step',
    steps: [
      {
        title: 'Download & install',
        body: <>Open <strong>{kidsRelease.fileName}</strong> in Downloads. Choose <strong>Install</strong>, or <strong>Update</strong> to keep an existing link. Keep the old app installed.</>,
        help: 'If Android asks for permission',
        detail: <>Ask your parent to review the source. If they approve, they can allow this browser to install the APK in Settings, then turn the permission off again after installation.</>,
      },
      {
        title: 'Get a pairing code',
        body: <>On the parent’s dashboard, select the child in <strong>Device Control</strong> and tap <strong>Link device</strong>.</>,
        help: 'Where to find the code',
        detail: <>Your parent selects <strong>Generate pairing code</strong> and saves the private recovery code. The one-time pairing code appears after they confirm. If it expires, generate a new one.</>,
      },
      {
        title: 'Link your device',
        body: <>Enter your child username, PIN or password and the pairing code in Kids. {kidsRelease.versionCode >= 2 && 'You can also scan the pairing QR inside Kids. '}With your parent, approve the link and allow notifications.</>,
        help: 'Permissions & controls',
        detail: <>Notifications make supervision visible. Tap <strong>Link device</strong> again if asked. Check the family screen to see which controls your phone supports.</>,
      },
    ],
  },
  gu: {
    title: 'ઇન્સ્ટોલેશન ગાઇડ',
    intro: 'વાલી સાથે તમારા હાલના Android ફોન પર ઍપ ઇન્સ્ટોલ કરો. રીસેટ, કમ્પ્યુટર કે એકાઉન્ટ હટાવવાની જરૂર નથી.',
    step: 'પગલું',
    steps: [
      {
        title: 'ડાઉનલોડ અને ઇન્સ્ટોલ કરો',
        body: <>Downloads માંથી <strong>{kidsRelease.fileName}</strong> ખોલો. <strong>Install</strong> પસંદ કરો. ઍપ પહેલેથી હોય તો તેને હટાવ્યા વિના <strong>Update</strong> કરો જેથી લિંક ચાલુ રહે.</>,
        help: 'Android પરવાનગી માગે તો',
        detail: <>પેરેન્ટને ડાઉનલોડનો સ્રોત ચકાસવા કહો. તેઓ સંમત હોય તો Settings માં આ બ્રાઉઝરને ઍપ ઇન્સ્ટોલ કરવાની પરવાનગી આપી શકે છે. ઇન્સ્ટોલ થયા પછી પરવાનગી બંધ કરી દો.</>,
      },
      {
        title: 'પેરિંગ કોડ મેળવો',
        body: <>પેરેન્ટના ડૅશબોર્ડમાં <strong>Device Control</strong> ખોલો. બાળક પસંદ કરીને <strong>Link device</strong> પર ટૅપ કરો.</>,
        help: 'કોડ ક્યાંથી મળશે?',
        detail: <>પેરેન્ટે <strong>Generate pairing code</strong> પસંદ કરી રિકવરી કોડ ખાનગી રીતે સાચવવાનો છે. તેની પુષ્ટિ કર્યા પછી પેરિંગ કોડ દેખાશે. સમય પૂરો થઈ જાય તો નવો કોડ બનાવો.</>,
      },
      {
        title: 'ડિવાઇસ લિંક કરો',
        body: <>ઍપમાં બાળકનું યુઝરનેમ, PIN અથવા પાસવર્ડ અને પેરિંગ કોડ નાખો. {kidsRelease.versionCode >= 2 && 'તમે ઍપમાં પેરિંગ QR પણ સ્કૅન કરી શકો છો. '}વાલીની સાથે લિંક અને નોટિફિકેશન મંજૂર કરો.</>,
        help: 'પરવાનગીઓ અને કંટ્રોલ',
        detail: <>નોટિફિકેશનથી દેખરેખની જાણ થાય છે. પૂછે તો ફરી <strong>Link device</strong> દબાવો. ફોન પર કયા કંટ્રોલ ઉપલબ્ધ છે તે ઍપમાં તપાસો.</>,
      },
    ],
  },
};

export function SetupGuide() {
  const [language, setLanguage] = useState<'en' | 'gu'>('en');
  const guide = guides[language];
  const nextLanguage = language === 'en' ? 'gu' : 'en';
  const childId = useAuthStore(state => state.initialized && state.role === 'child' ? state.user?.id : null);
  const t = (en: string, gu: string) => language === 'gu' ? gu : en;
  return (
    <section className={styles.guide} lang={language} aria-labelledby="guide-title">
      <header>
        <h2 id="guide-title">{guide.title}</h2>
        <button type="button" lang={nextLanguage} onClick={() => setLanguage(nextLanguage)}>
          <Languages size={17} aria-hidden /> {nextLanguage === 'gu' ? 'ગુજરાતી' : 'English'}
        </button>
      </header>
      <p>{guide.intro}</p>
      <ol className={styles.steps}>
        {guide.steps.map((step, index) => {
          const Icon = icons[index];
          return (
            <li key={index}>
              <div className={styles.stepTitle}>
                <span><Icon size={23} aria-hidden /></span>
                <div>
                  <small>{guide.step} {index + 1}</small>
                  <h3>{step.title}</h3>
                </div>
              </div>
              <p>{step.body}</p>
              <details>
                <summary>{step.help} <ChevronDown size={15} aria-hidden /></summary>
                <p>{step.detail}</p>
              </details>
            </li>
          );
        })}
      </ol>
      {childId && <LinkedDevices key={childId} language={language} />}
      <div className={styles.support}>
        <details>
          <summary>{t('Which protection can I use?', 'હું કઈ સુરક્ષા વાપરી શકું?')}</summary>
          {!kidsRelease.stable && <p>{t('The current preview offers manual pairing and visible app lists. The options below require the updated app.',
            'હાલના પૂર્વાવલોકનમાં કોડ વડે પેરિંગ અને ઍપની યાદી મળે છે. નીચેની સુવિધાઓ માટે અપડેટ જરૂરી છે.')}</p>}
          <p><strong>Enhanced Family Protection</strong> · {t(`Choose Enhanced when linking. In Kids ${kidsRelease.version}, approve notifications, Usage Access and Display over other apps together. A visible service starts automatically and updates the rules in the background. Android may delay or hide a restriction screen. Apps are not suspended.`,
            `લિંક કરતી વખતે Enhanced પસંદ કરો. Kids ${kidsRelease.version}માં વાલી સાથે Notifications, Usage Access અને Display over other apps મંજૂર કરો. દેખાતી સેવા આપમેળે શરૂ થાય છે અને નિયમો અપડેટ કરે છે. Android પ્રતિબંધની સ્ક્રીન મોડી બતાવી શકે અથવા છુપાવી શકે છે. ઍપ સસ્પેન્ડ થતી નથી.`)}</p>
          <p><strong>Standard Family Protection</strong> · {t('Share visible apps and receive reminders. Choose Usage Access for daily time reports. Apps stay available.',
            'દેખાતી ઍપની યાદી શેર કરો અને રિમાઇન્ડર મેળવો. રોજના વપરાશની માહિતી માટે Usage Access આપો. ઍપ ઉપલબ્ધ રહે છે.')}</p>
          <p><strong>{t('Website protection', 'વેબસાઇટ સુરક્ષા')}</strong> · {t('Kids 1.3.0 or later can filter Android DNS in both modes. After pairing, open Website protection with your guardian, select Set up website protection and approve the local VPN. It uses the phone’s VPN slot. Cached pages and private DNS services can bypass rules. Earlier personal versions filter only the Kids browser.',
            'Kids 1.3.0 કે પછીના વર્ઝનમાં બંને મોડમાં Android DNS ફિલ્ટર કરી શકાય છે. લિંક કર્યા પછી વાલી સાથે વેબસાઇટ સુરક્ષા ખોલો, સેટઅપ પસંદ કરો અને સ્થાનિક VPN મંજૂર કરો. એક વખતે એક VPN ચાલે છે. સાચવેલા પેજ અને અલગ DNS સેવા નિયમો ટાળી શકે છે. જૂના વર્ઝનમાં ફક્ત Kids બ્રાઉઝરમાં નિયમો લાગુ પડે છે.')}</p>
          <p><strong>Fully Managed Protection</strong> · {t('Optional Android suspension on supported new, empty dedicated phones only. Use the separate guardian guide at the Android welcome screen. A separate reset erases personal data. Never reset your current phone for this.',
            'ફક્ત નવા, ખાલી અને સમર્પિત સુસંગત ફોનમાં Android ઍપ સસ્પેન્ડ કરી શકે છે. Android ની સ્વાગત સ્ક્રીન પર વાલીની અલગ ગાઇડ વાપરો. રીસેટ કરવાથી વ્યક્તિગત ડેટા મટી જાય છે. આ માટે તમારો હાલનો ફોન ક્યારેય રીસેટ ન કરો.')}</p>
        </details>
        <details>
          <summary>{t('Installation help and recovery', 'ઇન્સ્ટોલેશન અને રિકવરી માટે મદદ')}</summary>
          <p>{t('If Android declines the update, keep the installed app and check the release version with your parent. Never disable security checks or clear app storage. If a permission is unavailable, continue with Standard.',
            'Android અપડેટ ન સ્વીકારે તો જૂની ઍપ રાખો અને વાલી સાથે વર્ઝન તપાસો. સુરક્ષા તપાસ બંધ કરશો નહીં કે ઍપનો ડેટા કાઢશો નહીં. પરવાનગી ન મળે તો Standard ચાલુ રાખો.')}</p>
          <p>{t('If a link expires, ask your parent for a fresh code. If already linked, open Kids and sync. For offline recovery, use Parent recovery with your guardian’s saved code, then reconnect to complete unlinking.',
            'કોડની મુદત પૂરી થઈ હોય તો વાલી પાસેથી નવો કોડ માગો. લિંક થયેલી ઍપ ખોલીને સિંક કરો. ઑફલાઇન રિકવરી માટે Parent recovery માં વાલીએ સાચવેલો કોડ વાપરો અને પછી ઇન્ટરનેટ જોડીને અનલિંક પૂરું કરો.')}</p>
        </details>
      </div>
    </section>
  );
}

type LinkStatus = {
  name: string; state: 'active' | 'unlinking'; last_seen: string | null; management_mode: string;
};

function LinkedDevices({ language }: { language: 'en' | 'gu' }) {
  const [devices, setDevices] = useState<LinkStatus[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const t = (en: string, gu: string) => language === 'gu' ? gu : en;
  async function check() {
    setBusy(true);
    setFailed(false);
    setDevices(null);
    try {
      // The server derives the child solely from the authenticated session.
      const { data, error } = await createClient().rpc('dc_device', { p_action: 'linked_devices' });
      if (error || !Array.isArray(data?.devices)) setFailed(true);
      else setDevices(data.devices);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return <div className={styles.links}>
    <button type="button" onClick={check} disabled={busy}>
      {busy ? t('Checking…', 'તપાસ ચાલુ છે…') : t('Check linked devices', 'લિંક થયેલા ફોન તપાસો')}
    </button>
    <div aria-live="polite">
      {failed && <p>{t('Unable to check. Try again or view the family screen in the app.', 'તપાસ થઈ નથી. ફરી પ્રયત્ન કરો અથવા ઍપમાં સ્થિતિ તપાસો.')}</p>}
      {devices?.length === 0 && <p>{t('No phone is linked to this account yet.', 'આ ખાતા સાથે હજી કોઈ ફોન જોડાયેલો નથી.')}</p>}
      {devices?.map((device, index) => <p key={index}>
        <strong>{device.name}</strong> · {device.state === 'unlinking' ? t('Unlinking', 'લિંક દૂર થઈ રહી છે') :
          device.management_mode === 'notification_permission_required' ? t('Notifications needed', 'નોટિફિકેશનની જરૂર છે') :
            t('Linked', 'લિંક થયેલ')}
        {device.last_seen && <> · {t('Last contact', 'છેલ્લો સંપર્ક')} {new Date(device.last_seen).toLocaleString(language)}</>}
      </p>)}
    </div>
  </div>;
}
