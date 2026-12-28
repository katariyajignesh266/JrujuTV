'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { BadgeCheck, Download, LockKeyhole, QrCode, Smartphone, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { FamilyDialog } from '@/components/shared/FamilyDialog';
import { kidsRelease } from '@/constants/kidsRelease';
import { ROUTES } from '@/constants/nav';
import styles from './Download.module.css';

function InfoDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return (
    <FamilyDialog labelledBy="kids-dialog-title" onClose={close} className={styles.dialog}>
      <div className={styles.content}>
        <header>
          <h2 id="kids-dialog-title">{title}</h2>
          <button type="button" onClick={close} aria-label="Close dialog"><X size={20} /></button>
        </header>
        {children}
      </div>
    </FamilyDialog>
  );
}

export function DownloadActions() {
  const [qrUrl, setQrUrl] = useState('');
  const [requested, setRequested] = useState(false);
  const [integrity, setIntegrity] = useState(false);

  return (
    <>
      <div className={styles.actions}>
        <a
          className={styles.download}
          href="/api/download/kids"
          download={kidsRelease.fileName}
          referrerPolicy="no-referrer"
          onClick={() => setRequested(true)}
        >
          <Download size={21} strokeWidth={2.4} aria-hidden /> Download for Android
        </a>
        <button
          type="button"
          className={styles.qr}
          aria-label="Show QR code"
          title="Open on another phone"
          aria-haspopup="dialog"
          onClick={() => setQrUrl(window.location.origin + ROUTES.kidsDownload)}
        >
          <QrCode size={22} aria-hidden /><span>QR code</span>
        </button>
      </div>
      <p className={styles.file}>
        <BadgeCheck size={17} aria-hidden /> Signed {kidsRelease.stable ? 'release' : 'preview'} APK <span>·</span> {kidsRelease.size}
        <span>·</span><button type="button" aria-haspopup="dialog" onClick={() => setIntegrity(true)}>Check file</button>
      </p>
      {!kidsRelease.stable && <p className={styles.preview}>This preview supports manual pairing and app lists on personal phones. Enhanced controls and pairing by QR need a newer release.</p>}
      <a className={styles.openApp} href="https://jrujutv.onrender.com/kids/open" rel="noreferrer">
        <Smartphone size={17} aria-hidden /> Open JrujuTV Kids
      </a>
      <p className={styles.fallback} id="open">Back here? Open JrujuTV Kids from your apps. If it’s missing, install it with your parent.</p>
      {requested && (
        <p role="status" className={styles.hint}>
          Check Downloads for <strong>{kidsRelease.fileName}</strong>. With a parent, choose <strong>Install</strong> or <strong>Update</strong>. If Android rejects an update, keep your existing app.
          {' '}If the download didn’t start, <a href={kidsRelease.apkUrl} rel="noreferrer">try GitHub directly</a>.
        </p>
      )}
      {qrUrl && (
        <InfoDialog title="Open on the child’s phone" close={() => setQrUrl('')}>
          <p>Scan with the Android camera to open the JrujuTV Kids {kidsRelease.version} download guide. This code cannot link a device or start managed setup.</p>
          <QRCodeSVG className={styles.code} value={qrUrl} size={246} level="M" marginSize={4} role="img" title="JrujuTV Kids download page" />
          <p className={styles.url}>{qrUrl}</p>
        </InfoDialog>
      )}
      {integrity && (
        <InfoDialog title="Check the Android file" close={() => setIntegrity(false)}>
          <p>{kidsRelease.fileName} · {kidsRelease.sizeBytes.toLocaleString('en-US')} bytes</p>
          <p>{kidsRelease.packageName} · Android app version {kidsRelease.versionName} (build {kidsRelease.versionCode})</p>
          <h3>File SHA-256</h3>
          <code className={styles.digest}>{kidsRelease.sha256}</code>
          <h3>Signing certificate SHA-256</h3>
          <code className={styles.digest}>{kidsRelease.certificateSha256}</code>
          <p>If the file or signature differs, stop. Keep your current app installed and your phone’s security checks on.</p>
        </InfoDialog>
      )}
    </>
  );
}

export function PrivacyPolicy({ standalone = false }: { standalone?: boolean }) {
  const [open, setOpen] = useState(false);
  const [gu, setGu] = useState(false);
  const t = (en: string, gujarati: string) => gu ? gujarati : en;
  const title = t('JrujuTV Kids privacy policy', 'JrujuTV Kids ગોપનીયતા નીતિ');
  const notice = (
    <>
          <button type="button" className={styles.language} onClick={() => setGu(!gu)} lang={gu ? 'en' : 'gu'}>
            {t('ગુજરાતી', 'English')}
          </button>
          <div lang={gu ? 'gu' : 'en'}>
            <h3>{t('Terms of use and guardian consent', 'ઉપયોગની શરતો અને વાલીની સંમતિ')}</h3>
            <p>{t('Only an authorized guardian may link a child’s phone. Read this with your child, agree on the rules and keep the recovery code private. Never use the app for hidden monitoring. GitHub hosts the installer. Downloading it does not link the phone.',
              'માત્ર અધિકૃત વાલી બાળકનો ફોન લિંક કરી શકે છે. બાળક સાથે આ માહિતી વાંચો, નિયમો નક્કી કરો અને રિકવરી કોડ ખાનગી રાખો. છૂપી દેખરેખ માટે આ ઍપ વાપરશો નહીં. GitHub પરથી ઍપ ડાઉનલોડ કરવાથી ફોન લિંક થતો નથી.')}</p>
            <h3>{t('What your family shares', 'પરિવાર સાથે શું શેર થાય છે')}</h3>
            <p>{t('With separate consent in Kids 1.3.0 or later, a visible local VPN checks website names requested through Android DNS on your phone. Allowed requests use your network’s resolver. The family account stores the sites a parent lists, the filter status, rule version and report time. Kids does not send DNS requests to JrujuTV, save browsing history or decrypt private pages. Disconnect in Kids or Android VPN settings. Another VPN, custom DNS and open connections can limit coverage.',
              'Kids 1.3.0 કે પછીના વર્ઝનમાં અલગ સંમતિથી સ્થાનિક VPN ફોન પર Android DNS મારફતે માંગેલા વેબસાઇટ નામ તપાસે છે. મંજૂર નામ નેટવર્કની DNS સેવા પર જાય છે. પરિવારના ખાતામાં વાલીએ આપેલી સાઇટની યાદી, સુરક્ષાની સ્થિતિ, નિયમનું વર્ઝન અને રિપોર્ટનો સમય રહે છે. Kids DNS વિનંતીઓ JrujuTV ને મોકલતું નથી, બ્રાઉઝિંગ ઇતિહાસ સાચવતું નથી કે ખાનગી પેજ વાંચતું નથી. Kids અથવા Android VPN સેટિંગ્સમાં બંધ કરી શકાય છે. બીજું VPN, અલગ DNS કે પહેલેથી ચાલુ કનેક્શનથી સુરક્ષા મર્યાદિત થઈ શકે છે.')}</p>
            <p>{t('The linked parent sees your device name, model, Android and app versions, visible app list, protection and permission status, last contact, rules, requests and restriction reports. When supported and authorized, Usage Access shares daily time per app. Enhanced checks which app is open on your phone and reports when its restriction screen appeared. After setup, Enhanced starts automatically and syncs in the background with a visible notification. Android Settings controls permissions.',
              'લિંક કરેલા વાલી ફોનનું નામ, મોડેલ, Android અને ઍપનું વર્ઝન, દેખાતી ઍપની યાદી, સુરક્ષા અને પરવાનગીની સ્થિતિ, છેલ્લો સંપર્ક, નિયમો, વિનંતીઓ અને પ્રતિબંધની માહિતી જોઈ શકે છે. સુવિધા ઉપલબ્ધ હોય અને Usage Access આપો તો રોજનો ઍપ વપરાશ શેર થાય છે. Enhanced ફોન પર કઈ ઍપ ખૂલી છે તે તપાસે છે અને ક્યારે પ્રતિબંધ દેખાયો તેની માહિતી આપે છે. સેટઅપ પછી Enhanced આપમેળે શરૂ થાય છે અને સૂચના સાથે બૅકગ્રાઉન્ડમાં નિયમો અપડેટ કરે છે. Android Settings માંથી પરવાનગી બદલી શકાય છે.')}</p>
            <p>{t('Supabase stores family records. Firebase uses a device token for sync signals. Device controls do not collect messages, keystrokes, files or browsing content. Sites you visit have their own privacy practices.',
              'પરિવારની માહિતી Supabase પર રહે છે. Firebase સમન્વય માટે ફોનનું ટોકન વાપરે છે. ડિવાઇસ કંટ્રોલ તમારા સંદેશા, ટાઇપ કરેલું લખાણ, ફાઇલો કે વેબપેજની સામગ્રી એકત્ર કરતું નથી. વેબસાઇટની પોતાની ગોપનીયતા નીતિ હોય છે.')}</p>
            <h3>{t('Recovery and data retention', 'રિકવરી અને માહિતીનો સંગ્રહ')}</h3>
            <p>{t('Daily usage, resolved requests and event history normally expire after about 30 days. The link, settings and inventory remain until removed. Backups follow the hosting provider’s retention period.',
              'રોજનો વપરાશ, પૂર્ણ થયેલી વિનંતીઓ અને પ્રવૃત્તિનો ઇતિહાસ સામાન્ય રીતે આશરે ૩૦ દિવસ રહે છે. લિંક, સેટિંગ્સ અને ઍપની યાદી હટાવો ત્યાં સુધી રહે છે. બૅકઅપનો સમય હોસ્ટિંગ સેવાની નીતિ મુજબ છે.')}</p>
            <p>{t('In Device settings, your parent can choose Unlink device and wait for confirmation. Offline, open Parent recovery in the app and reconnect afterward. Unlinking releases JrujuTV restrictions without erasing the phone. Android may retain management on a dedicated phone. Separate account deletion in Settings permanently removes account data after unlinking.',
              'વાલી Device settings માં Unlink device પસંદ કરીને પુષ્ટિની રાહ જુએ. ઑફલાઇન હોય તો ઍપમાં Parent recovery ખોલો અને પછી ઇન્ટરનેટ જોડો. અનલિંક કરવાથી ફોનનો ડેટા ભૂંસ્યા વિના JrujuTV ના પ્રતિબંધ દૂર થાય છે. સમર્પિત ફોનમાં Android નું સંચાલન રહી શકે છે. અનલિંક કર્યા પછી Settings માંથી એકાઉન્ટ અલગથી કાઢવાથી ખાતાની માહિતી કાયમ માટે દૂર થાય છે.')}</p>
            <p>{t('After confirmation, a parent may use Delete unlinked cloud record to remove that device’s history from JrujuTV.',
              'પુષ્ટિ પછી વાલી Delete unlinked cloud record પસંદ કરીને તે ફોનનો ઇતિહાસ JrujuTV પરથી કાઢી શકે છે.')}</p>
          </div>
    </>
  );
  if (standalone) {
    return <article className={`${styles.content} ${styles.policyPage}`}>
      <h1>{title}</h1>{notice}
      <Link className={styles.policyLink} href={ROUTES.kidsDownload}>{t('Back to download', 'ડાઉનલોડ પર પાછા જાઓ')}</Link>
    </article>;
  }
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <LockKeyhole size={16} aria-hidden /> Privacy Policy
      </button>
      {open && <InfoDialog title={title} close={() => setOpen(false)}>
        {notice}
        <Link className={styles.policyLink} href="/download/privacy">{t('Open full page', 'આખું પાનું ખોલો')}</Link>
      </InfoDialog>}
    </>
  );
}
