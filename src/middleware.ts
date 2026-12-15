import { type NextRequest } from 'next/server';
import { updateSession } from '@/lib/supabase/middleware';

export async function middleware(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public assets (icons, manifest, sw.js)
     * - health, ping and the public APK redirect (no session needed)
     */
    '/((?!_next/static|_next/image|favicon.ico|icons/|manifest.webmanifest|sw.js|(?:api/)?health|(?:api/)?ping|api/download/kids/?$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
