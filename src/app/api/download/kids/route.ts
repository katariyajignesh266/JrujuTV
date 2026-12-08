import { KIDS_APP_DOWNLOAD_URL } from '@/constants/kids-app';

export function GET() {
  return Response.redirect(KIDS_APP_DOWNLOAD_URL, 302);
}
