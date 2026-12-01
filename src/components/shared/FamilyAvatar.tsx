import { Star } from 'lucide-react';
import styles from './FamilyAvatar.module.css';

export function FamilyAvatar({ name, index = 0 }: { name: string; index?: number }) {
  const initial = Array.from(name.trim())[0]?.toLocaleUpperCase();
  return (
    <span className={styles.avatar} data-tone={Math.abs(index) % 5} aria-hidden="true">
      {initial || <Star size={20} strokeWidth={1.6} />}
    </span>
  );
}
