import type { Metadata } from 'next';
import '../landing.css';
import '../story.css';

// Preview of the new air section. Not linked anywhere and not for search engines.
export const metadata: Metadata = { title: 'Pratinjau · EcoPulse Indonesia', robots: { index: false, follow: false } };

export default function LabLayout({ children }: { children: React.ReactNode }) {
  return children;
}
