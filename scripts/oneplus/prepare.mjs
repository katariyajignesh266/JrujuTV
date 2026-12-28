/** Build an isolated copy from an allowlist. No Gradle config, client key, Firebase file or production URL is copied. */
import { readFileSync, writeFileSync, mkdirSync, cpSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isIPv4 } from 'node:net';
import { X509Certificate } from 'node:crypto';
import assert from 'node:assert/strict';

const home = join(process.env.LOCALAPPDATA, 'JrujuTV', 'OnePlus-1.1.0');
const stage = join(home, 'build-' + process.argv[2]);
const addr = process.argv[3];
assert.match(process.argv[2], /^[0-9a-f]{32}$/);
assert.ok(isIPv4(addr) && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(addr));
const src = resolve('android-child/app/src/main');
const dest = join(stage,'src/main');
const java = 'java/com/jrujutv/kids';
const read = p => readFileSync(p,'utf8').replaceAll('\r\n','\n');
const save = (p,body) => writeFileSync(join(stage,p),body,{flag:'wx'});
assert.ok(!existsSync(stage));
mkdirSync(join(dest,java), {recursive:true});
cpSync(join(src,'res'),join(dest,'res'),{recursive:true,filter:f=>!f.endsWith('device_admin.xml')});
mkdirSync(join(dest,'res/raw'),{recursive:true});
for (const lang of ['values','values-gu']) {
  const file=join(dest,'res',lang,'strings.xml');
  writeFileSync(file,read(file).replace(/ *<string name="(check_invitation|back_to_controls)">[^\n]*\n/g,'').replaceAll('JrujuTV Kids','JrujuTV Test'));
}
const cert = readFileSync(join(home,'server-' + addr + '.cer'));
assert.equal(new X509Certificate(cert).checkIP(addr),addr);
save('src/main/res/raw/stage_cert.cer',cert);
save('src/main/res/xml/staging_network.xml','<network-security-config><base-config cleartextTrafficPermitted="false"><trust-anchors><certificates src="system"/></trust-anchors></base-config><domain-config cleartextTrafficPermitted="false"><domain includeSubdomains="false">'+addr+'</domain><trust-anchors><certificates src="@raw/stage_cert"/></trust-anchors></domain-config></network-security-config>');
const manifest = read(join(src,'AndroidManifest.xml'))
  .replace('android:label="JrujuTV Kids"', 'android:label="JrujuTV Test" android:networkSecurityConfig="@xml/staging_network"')
  .replace(/ *<intent-filter android:autoVerify="true">[\s\S]+?<\/intent-filter>/,'')
  .replace(/ *<activity android:name="\.WatchActivity"[\s\S]+?<\/receiver>/,'')
  .replace(/ *<service android:name="\.PushService"[^\n]+/,'')
  .replace(/ *<meta-data android:name="firebase_[^\n]+/g,'');
assert.doesNotMatch(manifest,/DEVICE_ADMIN|\.GuardianAdmin|\.WatchActivity|\.ProvisionActivity|\.PushService|onrender|firebase/i);
assert.match(manifest,/\.DeviceEvents/);
assert.match(manifest,/networkSecurityConfig=/);
save('src/main/AndroidManifest.xml',manifest);
for(const name of ['ChromeRules','DeviceApi','DeviceEvents','DeviceInventory','DeviceWorker','DnsPackets','DnsQuestion','NetworkDns','WebsiteVpn','DomainPolicy','EnhancedSync','FamilyBrowser','FamilyGate','FamilyRules','GuardianAdmin','MainActivity','Notice','Pairing','PolicyEngine','TimeRules','Vault']) {
  let code=read(join(src,java,name+'.java'));
  if(name==='MainActivity'){
    code=code.replace(/ *button\("Check for updates"[\s\S]*?ReleaseCheck\.SITE \+ "\/download"\)\)\)\);/,'')
      .replace(/ *button\("Watch JrujuTV"[^\n]*/,'')
      .replace('TextView title = text("JrujuTV Kids", 30);',
        'TextView title = text("JrujuTV Test · 1.3.0", 26);\n        text(t("Local Wi-Fi test only. Use the test login from the computer. Only Chrome, YouTube, Instagram and eligible games are included.", "ફક્ત સ્થાનિક Wi-Fi પરીક્ષણ. કમ્પ્યુટરમાં દેખાતું ટેસ્ટ લોગિન જ વાપરો. Chrome, YouTube, Instagram અને યોગ્ય ગેમનો જ સમાવેશ થાય છે."), 15);')
      .replace('No reset or computer is needed.', 'Keep the local test server running.')
      .replace('રીસેટ કે કમ્પ્યુટરની જરૂર નથી.', 'સ્થાનિક ટેસ્ટ સર્વર ચાલુ રાખો.')
      .replace('if (!consent.isChecked() || child.isEmpty()', 'if (!"oneplus".equals(child)) { feedback("Use the local test login only."); return; }\n            if (!consent.isChecked() || child.isEmpty()');
    assert.ok(code.includes('Use the local test login only.') && code.includes('Local Wi-Fi test only.'));
  }
  if(name==='DeviceInventory'){
    code=code.replace('apps.put(app.activityInfo.packageName, app.activityInfo.applicationInfo);',
      'if ("com.jrujutv.fixture".equals(app.activityInfo.packageName) || ELIGIBLE_SYSTEM.contains(app.activityInfo.packageName) || "com.instagram.android".equals(app.activityInfo.packageName) || app.activityInfo.applicationInfo.category == ApplicationInfo.CATEGORY_GAME)\n                apps.put(app.activityInfo.packageName, app.activityInfo.applicationInfo);');
    assert.ok(code.includes('"com.instagram.android".equals'));
  }
  if(name==='DeviceWorker') code=code.replace(/^import com\.google\.(firebase|android\.gms\.tasks).*;\n/gm,'')
    .replace(/ *if \(!FirebaseApp\.getApps\(c\)\.isEmpty\(\)\) \{[\s\S]*?\n        \}\n/,'\n');
  if(name==='Notice') code=code.replaceAll('JrujuTV Kids ·','JrujuTV Test ·');
  assert.doesNotMatch(code,/firebase|\.supabase\.co|onrender\.com|ReleaseCheck|WatchActivity|ProvisionActivity|PushService/i);
  save('src/main/'+java+'/'+name+'.java',code);
}
const prod=read('android-child/app/build.gradle');
assert.ok(prod.includes("versionName '1.3.0'") && prod.includes('versionCode 4'));
const dependencies = prod.split('\n').filter(line=>/^    implementation '(com.google.android.gms:play-services-code-scanner|androidx.work:work-runtime):/.test(line));
assert.equal(dependencies.length,2);
save('settings.gradle',read('android-child/settings.gradle').split('rootProject.name')[0]+"rootProject.name='OnePlusStage'\n");
save('gradle.properties','android.useAndroidX=true\norg.gradle.jvmargs=-Xmx1536m -Dfile.encoding=UTF-8\n');
save('build.gradle',[
  "plugins { id 'com.android.application' version '8.11.1' }",
  "android { namespace 'com.jrujutv.kids'; compileSdk 36",
  "    defaultConfig { applicationId 'com.jrujutv.kids.staging'; minSdk 28; targetSdk 36; versionName '1.3.0'; versionCode 4",
  "        buildConfigField 'String', 'SUPABASE_URL', '\"https://"+addr+":48631\"'",
  "        buildConfigField 'String', 'SUPABASE_KEY', '\"local-oneplus-stage\"'",
  "    }",
  "    buildFeatures { buildConfig true }",
  "    compileOptions { sourceCompatibility JavaVersion.VERSION_17; targetCompatibility JavaVersion.VERSION_17 }",
  "}",
  "dependencies {", ...dependencies, "}"
].join('\n'));
