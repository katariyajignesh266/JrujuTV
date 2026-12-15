'use client';

import { useState } from 'react';
import { ChevronDown, KeyRound, Languages, Link2, Smartphone } from 'lucide-react';
import { kidsRelease } from '@/constants/kidsRelease';
import styles from './Download.module.css';

const icons = [Smartphone, KeyRound, Link2];

const guides = {
  en: {
    title: 'Installation guide',
    intro: 'Install the app on the child’s Android device only. Parents use the website.',
    step: 'Step',
    steps: [
      {
        title: 'Download & install',
        body: <>Open <strong>{kidsRelease.fileName}</strong> from Downloads and tap <strong>Install</strong> with a parent.</>,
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
        body: <>Enter the child’s username, PIN or password and pairing code in the app. With a parent’s approval, tap <strong>Link device</strong>.</>,
        help: 'Permissions & controls',
        detail: <>Allow notifications and tap <strong>Link device</strong> again if prompted. Usage access enables screen time reports. Blocking apps requires a fully managed Android device.</>,
      },
    ],
  },
  gu: {
    title: 'ઇન્સ્ટોલેશન ગાઇડ',
    intro: 'ઍપ ફક્ત બાળકના Android ડિવાઇસમાં ઇન્સ્ટોલ કરો. પેરેન્ટ્સ વેબસાઇટ વાપરી શકે છે.',
    step: 'પગલું',
    steps: [
      {
        title: 'ડાઉનલોડ અને ઇન્સ્ટોલ કરો',
        body: <>Downloads માંથી <strong>{kidsRelease.fileName}</strong> ખોલો અને પેરેન્ટની સાથે <strong>Install</strong> પર ટૅપ કરો.</>,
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
        body: <>ઍપમાં બાળકનું યુઝરનેમ, PIN અથવા પાસવર્ડ અને પેરિંગ કોડ નાખો. પેરેન્ટની મંજૂરીથી <strong>Link device</strong> પર ટૅપ કરો.</>,
        help: 'પરવાનગીઓ અને કંટ્રોલ',
        detail: <>પૂછે તો નોટિફિકેશનની પરવાનગી આપીને ફરી <strong>Link device</strong> દબાવો. સ્ક્રીન ટાઇમ રિપોર્ટ માટે Usage access આપો. ઍપ બ્લૉક કરવા માટે fully managed Android ડિવાઇસ જરૂરી છે.</>,
      },
    ],
  },
};

export function SetupGuide() {
  const [language, setLanguage] = useState<'en' | 'gu'>('en');
  const guide = guides[language];
  const nextLanguage = language === 'en' ? 'gu' : 'en';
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
    </section>
  );
}
