'use client';
import { useEffect, useState } from 'react';
import AirBody from '@/components/AirBody';
import { loadStory, pickCity, cleanest, type StoryData, type Lang } from '@/lib/story';

export default function Lab() {
  const [lang, setLang] = useState<Lang>('id');
  const [data, setData] = useState<StoryData | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    try { const l = localStorage.getItem('ep.lang'); if (l === 'en' || l === 'id') setLang(l); setSaved(localStorage.getItem('ep.city')); } catch { /* private mode */ }
    loadStory().then(setData).catch(() => {});
  }, []);
  const city = data ? pickCity(data.cities, saved) : null;
  return (
    <div className="lp st" style={{ marginTop: 0 }}>
      <p style={{ margin: 0, padding: '8px 16px', fontSize: 12, color: '#C9D0E0', background: '#17243F', textAlign: 'center' }}>
        {lang === 'id' ? 'Pratinjau bagian udara yang baru. Belum tampil di halaman utama.' : 'Preview of the new air section. Not on the home page yet.'}{' '}
        <button onClick={() => setLang(lang === 'id' ? 'en' : 'id')} style={{ background: 'none', border: 0, color: '#F4F1EA', textDecoration: 'underline', cursor: 'pointer', fontSize: 12 }}>{lang === 'id' ? 'English' : 'Indonesia'}</button>
      </p>
      {city ? <AirBody city={city} other={data ? cleanest(data.cities) : null} lang={lang} /> : <p style={{ padding: 80, textAlign: 'center', color: '#C9D0E0' }}>…</p>}
    </div>
  );
}
