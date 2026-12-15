const version = '1.0.0';
const fileName = 'JrujuTV-Kids.apk';
const releases = 'https://github.com/katariyajignesh266/JrujuTV/releases';

export const kidsRelease = {
  version,
  fileName,
  size: '8.5 MB',
  android: 'Android 9+',
  apkUrl: `${releases}/download/v${version}/${fileName}`,
  notesUrl: `${releases}/tag/v${version}`,
} as const;
