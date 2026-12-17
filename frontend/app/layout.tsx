import type { Metadata, Viewport } from 'next';
import { DM_Sans, Fredoka, Syne } from 'next/font/google';
import { Providers } from '@/components/Providers';
import './globals.css';

const syne = Syne({ subsets: ['latin'], variable: '--font-syne', weight: ['600', '700', '800'] });
const fredoka = Fredoka({ subsets: ['latin'], variable: '--font-fredoka', weight: ['500', '600', '700'] });
const dm = DM_Sans({ subsets: ['latin'], variable: '--font-dm' });

export const metadata: Metadata = {
  title: 'SecretSanta, Sorted',
  description: 'Constraint-aware Secret Santa. Less organising. More surprising. Zero matching drama.',
  // Reveal links contain secrets: keep them out of search indexes and referrers.
  robots: { index: false },
  referrer: 'no-referrer',
};
export const viewport: Viewport = { themeColor: '#0B1215', width: 'device-width', initialScale: 1 };

const themeInit = `try{var t=localStorage.getItem('sss:theme');if(t==='candy'||t==='midnight')document.documentElement.dataset.theme=t;}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="midnight" suppressHydrationWarning className={`${syne.variable} ${fredoka.variable} ${dm.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
