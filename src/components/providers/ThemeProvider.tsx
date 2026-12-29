'use client';

import { useEffect } from 'react';
import { useTheme } from '@/hooks/useTheme';

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // This hook syncs Zustand theme state → `dark` class on <html>
  useTheme();
  useEffect(() => {
    // Let the feed paint in the system font while the brand fonts download.
    const fonts = document.createElement('link');
    fonts.rel = 'stylesheet';
    fonts.href = 'https://fonts.googleapis.com/css2?family=Inter:ital,opsz,wght@0,14..32,300;0,14..32,400;0,14..32,500;0,14..32,600;0,14..32,700;0,14..32,800;1,14..32,400&family=Outfit:wght@400;500;600;700;800;900&display=swap';
    document.head.appendChild(fonts);
    return () => fonts.remove();
  }, []);
  return <>{children}</>;
}

