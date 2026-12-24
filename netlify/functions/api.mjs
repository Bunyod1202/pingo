// Netlify funksiyasi: /api/* va /uploads/* so'rovlarini muzey yadrosiga uzatadi.
// Ma'lumotlar Netlify Blobs'da saqlanadi. Admin paroli: Netlify'dagi ADMIN_PASSWORD, logini: ADMIN_LOGIN (bo'lmasa — admin).
import { getStore } from '@netlify/blobs';
import { createMuseum } from '../../core/museum.mjs';

// Ombor bir lahza javob bermasa, tez qayta uriniladi. Kutubxonaning o'zi har safar 5 soniya kutadi —
// o'yin qotib qolardi, shuning uchun oxirgi xato unga "qayta urinma" (424) qilib beriladi.
async function quick(url, options) {
  for (let i = 0; ; i++) {
    let r = null;
    try { r = await fetch(url, { ...options, signal: AbortSignal.timeout(String(url).includes('img') ? 20000 : 4000) }); } catch {}
    if (r && r.status !== 429 && r.status < 500) return r;
    if (i >= 2) return new Response(null, { status: 424, headers: { 'x-nf-error': `ombor javob bermadi (${r?.status || 'aloqa yo\'q'})` } });
    await new Promise(q => setTimeout(q, 80 + i * 220));
  }
}

let museum;
function get() {
  if (museum) return museum;
  // Netlify ombor kalitini har so'rovda yangilaydi, eskisi esa muddati o'tib ishlamay qoladi.
  // Shuning uchun getStore natijasi saqlab qo'yilmaydi: har amalda yangi kalit bilan olinadi.
  const go = fn => fn(getStore({ name: 'pingvin-muzeyi', consistency: 'strong', fetch: quick }));
  const key = k => k.replace('*', '_all'); // umumiy kino kaliti: maxsus belgisiz saqlanadi
  const store = {
    getJSON: k => go(s => s.get(key(k), { type: 'json' })),
    setJSON: (k, v) => go(s => s.setJSON(key(k), v)),
    del: k => go(s => s.delete(key(k))),
    list: async prefix => (await go(s => s.list({ prefix }))).blobs.map(b => b.key),
    async getBin(k) {
      const r = await go(s => s.getWithMetadata(k, { type: 'arrayBuffer' }));
      return r ? { data: r.data, type: r.metadata?.type || null } : null;
    },
    setBin: (k, bytes, type) => go(s => s.set(k, bytes, { metadata: { type } })),
    delBin: k => go(s => s.delete(k)),
  };
  museum = createMuseum(store, { password: () => Netlify.env.get('ADMIN_PASSWORD'), login: () => Netlify.env.get('ADMIN_LOGIN') });
  return museum;
}

export default async req => get().handle(req);

export const config = { path: ['/api/*', '/uploads/*'] };
