'use client';

import { ShortsContainer } from '@/features/shorts/components/ShortsContainer';
import { useAuthStore } from '@/store/authStore';

export default function ShortsPage() {
  const viewer = useAuthStore(state => state.user?.id ?? 'guest');
  return <ShortsContainer key={viewer} />;
}
