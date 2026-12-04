import type { Metadata } from 'next';
import './hari-ini.css';

export const metadata: Metadata = {
  title: 'Hari ini · EcoPulse Indonesia',
  description: 'Udara kotamu sekarang, waktu terbaik untuk keluar, dan tebakan harian. Gratis, dari data stasiun dan satelit.',
  alternates: { canonical: '/hari-ini' },
};

export default function TodayLayout({ children }: { children: React.ReactNode }) {
  return children;
}
