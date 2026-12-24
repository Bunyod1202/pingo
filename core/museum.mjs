// Pingvin muzeyi — umumiy API yadrosi.
// Bir xil kod kompyuterdagi serverda (server.mjs) ham, Netlify funksiyasida ham ishlaydi.
// "store" — saqlash joyi: lokalda papka/xotira, Netlify'da Netlify Blobs.
import crypto from 'node:crypto';

const MAX_UPLOAD = 6 * 1024 * 1024; // Netlify funksiyasi 6 MB dan katta so'rov qabul qilmaydi
const FRESH_MS = 25000;               // shu vaqt ichida xabar bermagan pingvin "chiqib ketgan" hisoblanadi
const STALE_MS = 120000;
const VOICE_MS = 60000;               // ovozga ulanish xabari shuncha vaqt kutadi
const MIME = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp3: 'audio/mpeg' };
const STATUES = ['penguin', 'tree', 'gifts', 'snowman', 'globe', 'igloo'];
const NY = { m: 'auto', p: 13 }; // Yangi yil bezagi: m — auto/on/off, p — qismlar (1 chiroqlar, 2 archalar, 4 gulchambar va sovg'alar, 8 sanoq)
const MAX_MUSIC_PARTS = 7; // har bo'lagi 3 MB gacha (Netlify so'rov chegarasi sababli bo'lib yuklanadi)

const rid = (n = 8) => crypto.randomBytes(n).toString('hex');
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);
const CHARS = ['penguin', 'bear', 'cat', 'robot', 'kid'];
const okChar = c => (CHARS.includes(c) ? c : 'penguin');
const okColor = c => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#2f9fdc');
const coord = (v, d) => (Number.isFinite(+v) ? Math.max(-500, Math.min(500, Math.round(+v * 100) / 100)) : d);
const seatNo = v => (Number.isInteger(v) && v >= 0 && v < 200 ? v : -1); // o'rindiq raqami, -1 — tik turibdi
// guruh ID si: har bir guruhning mehmonlari, suhbati va effektlari alohida saqlanadi
export const roomOf = v => { const s = String(v ?? '').trim().toLowerCase(); return /^[a-z0-9-]{3,20}$/.test(s) ? s : null; };
const placeOf = v => (['c', 'h', 'k', 'f', 'l', 'g', 'a', 'o', 's'].includes(v) ? v : 'm'); // m — muzey, c — kinoteatr, h — hovli, k — kafe, f — foye, l — kutubxona, g — Game zone, a — akvarium, o — kulgi xonasi, s — chana tepaligi
const orderOf = v => (typeof v === 'string' && /^\d{13}:\d{1,2}(,\d{1,2}){0,3}$/.test(v) ? v : ''); // kafe buyurtmasi: vaqt:taom raqamlari
const hexId = v => (typeof v === 'string' && /^[a-f0-9]{16}$/.test(v) ? v : '');
const ARCADE = ['ilon', 'sakra', 'gisht', 'ikki']; // Game zone avtomatlari
const int = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max ? v : 0);
const CURTAIN = 12500; // parda 10 soniyadan keyin ochiladi, yana 2,5 soniyadan keyin kino boshlanadi
const EMPTY_MS = 300000; // zal shuncha bo'sh tursa, keyingi kirganlarga kino boshidan qo'yiladi
const okUid = v => typeof v === 'string' && /^[a-f0-9]{16}$/.test(v);
const SEASONS = ['winter', 'spring', 'summer', 'autumn', 'auto']; // fasl: admin tanlaydi
const MAN_N = 3, MAN_REST = 600000; // qorbobo: nechta dumaloq kerak va tayyor bo'lgach qancha turadi
const SH_START = Array.from({ length: 64 }, (_, i) => { const y = i >> 3, x = i & 7; return (x + y) % 2 ? (y < 3 ? 'b' : y > 4 ? 'w' : '.') : '.'; }).join('');
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

export function imageExt(b) {
  b = new Uint8Array(b);
  const s = (i, j) => String.fromCharCode(...b.slice(i, j));
  if (b.length > 8 && b[0] === 0x89 && s(1, 4) === 'PNG') return 'png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 6 && s(0, 4) === 'GIF8') return 'gif';
  if (b.length > 12 && s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return 'webp';
  return null;
}

/**
 * store: {
 *   getJSON(key) -> value|null, setJSON(key, value), del(key), list(prefix) -> [keys],
 *   getBin(key) -> {data, type}|null, setBin(key, bytes, type), delBin(key)
 * }
 * opts: { password: () => string|undefined, login?: () => string|undefined, urls?: (request) => [string] }
 */
export function createMuseum(store, opts) {
  const secret = () => opts.password() || 'pingvin-no-password';
  const sign = (what) => crypto.createHmac('sha256', secret()).update(what).digest('hex');
  const peerKey = (room, id) => sign('peer:' + room + ':' + id).slice(0, 32);
  const adminLogin = () => String(opts.login?.() || 'admin').trim().toLowerCase();
  const adminToken = () => sign('admin:v2:' + adminLogin());
  const isAdmin = req => !!opts.password() && safeEq(req.headers.get('x-admin') || '', adminToken());
  const okPeer = b => !!roomOf(b.room) && typeof b.id === 'string' && /^[a-f0-9]{16}$/.test(b.id) && safeEq(String(b.key || ''), peerKey(roomOf(b.room), b.id));

  // guruhga ruxsat: gr/<guruh> = { open, owner, name, at }. Yangi guruhga birinchi kirgan odam (owner) yolg'iz
  // yuradi, qolganlar admin ochgandan keyingina kira oladi. Hamma tekshiruv shu yerda — brauzerga ishonilmaydi.
  const gateOf = room => store.getJSON('gr/' + room);
  const mayEnter = (g, uid, req) => !!g?.open || isAdmin(req) || !!g?.owner && okUid(uid) && g.owner === uid;
  // guruh yopilsa, ichida qolib ketgan mehmonning eski kaliti ham ishlamaydi
  async function inRoom(b) {
    if (!okPeer(b)) return false;
    const room = roomOf(b.room), g = await gateOf(room);
    if (g?.open) return true;
    const p = await store.getJSON(`p/${room}/${b.id}`);
    return !!p && (!!p.ad || !!g?.owner && p.u === g.owner);
  }

  async function loadArts() {
    const a = await store.getJSON('arts');
    return a && Array.isArray(a.list) ? a : { v: 0, list: [] };
  }
  async function saveArts(a) { a.v = (a.v || 0) + 1; await store.setJSON('arts', a); return a; }
  // a.room bor — faqat shu guruhniki, yo'q — hamma guruhlarga ko'rinadi
  const visible = (list, room) => list.filter(a => !a.room || a.room === room);
  // guruh sozlamalari: haykal va musiqa. '*' — hamma guruhlar uchun
  function setFor(arts, room) {
    const all = arts.sets?.['*'] || {}, own = room === '*' ? {} : arts.sets?.[room] || {};
    const m = own.music || all.music;
    const song = (x, a) => ({ id: x.id, of: x.of, name: x.name, all: a });
    const juke = [...(own.juke || []).map(x => song(x, false)), ...(all.juke || []).map(x => song(x, true))];
    return { juke, ny: own.ny || all.ny || NY, sea: own.sea || all.sea || 'winter', statue: own.statue || all.statue || 'penguin', music: m ? { ...m, all: !own.music } : null };
  }
  async function dropMusic(m) { if (m) for (let i = 0; i < m.of; i++) await store.delBin(`img/${m.id}.${i}.mp3`).catch(() => {}); }
  function freeSlot(list, want, room) {
    // umumiy rasm uchun joy hamma guruhlarda bo'sh bo'lishi kerak
    const used = new Set((room ? visible(list, room) : list).map(a => a.slot));
    if (Number.isInteger(want) && want >= 0 && want < 1000 && !used.has(want)) return want;
    let k = 0; while (used.has(k)) k++; return k;
  }

  async function addImage(bytes, { title, note, slot, source, room }) {
    const ext = imageExt(bytes);
    if (!ext) return null;
    const id = rid(); const file = `${id}.${ext}`;
    await store.setBin('img/' + file, bytes, MIME[ext]);
    const arts = await loadArts();
    const a = { id, file, title: clean(title, 80), note: clean(note, 120), slot: freeSlot(arts.list, slot, room), at: Date.now() };
    if (room) a.room = room;
    if (source) a.source = source;
    arts.list.push(a);
    await saveArts(arts);
    return a;
  }
  async function removeArt(match) {
    const arts = await loadArts();
    const gone = arts.list.filter(match);
    if (!gone.length) return [];
    arts.list = arts.list.filter(a => !gone.includes(a));
    await saveArts(arts);
    for (const a of gone) await store.delBin('img/' + a.file).catch(() => {});
    return gone;
  }

  // ovozli suhbat: server faqat brauzerlarni tanishtiradi, ovozning o'zi bu yerdan o'tmaydi.
  // v/<guruh>/<kimga>/<kimdan> — har juftlikda bitta oxirgi xabar turadi
  const dropVoice = async (room, id) => { for (const k of await store.list(`v/${room}/${id}/`)) await store.del(k); };
  async function voiceFor(room, id, since, now) {
    const all = await Promise.all((await store.list(`v/${room}/${id}/`)).map(async k => {
      const m = await store.getJSON(k).catch(() => null);
      if (m && now - m.t > VOICE_MS) { store.del(k).catch(() => {}); return null; }
      return m;
    }));
    return all.filter(m => m && m.t > (+since || 0) - 5000); // takrorini brauzer o'zi tashlab yuboradi
  }

  async function peersExcept(room, id, now) {
    const keys = await store.list(`p/${room}/`);
    const out = [];
    await Promise.all(keys.map(async k => {
      if (k === `p/${room}/${id}`) return;
      const p = await store.getJSON(k).catch(() => null);
      if (!p) return;
      if (now - p.t > STALE_MS) { store.del(k).catch(() => {}); dropVoice(room, p.id).catch(() => {}); return; }
      if (now - p.t < FRESH_MS) out.push({ id: p.id, name: p.name, color: p.color, ch: okChar(p.ch), g: p.g ? 1 : 0, x: p.x, z: p.z, r: p.r, w: p.w, s: seatNo(p.s), pl: placeOf(p.pl), it: p.it & 15, em: int(p.em, 8000), sc: int(p.sc, 9999), wr: int(p.wr, 127), od: orderOf(p.od), br: int(p.br, 100), sd: int(p.sd, 3), on: hexId(p.on), vx: coord(p.vx, 0), vz: coord(p.vz, 0), vc: hexId(p.vc), vm: p.vm ? 1 : 0, look: p.look });
    }));
    return out;
  }
  // guruh ekrani: guruhning o'ziga qo'yilgan kino umumiysidan ustun, bo'lmasa eng oxirgi buyruq.
  // all — umumiy ('*') kino belgisi; guruh uni pauza qilsa, nusxasi ham umumiy bo'lib qoladi
  async function cineOf(room) {
    const [a, b] = await Promise.all([store.getJSON('cine/' + room), room === '*' ? null : store.getJSON('cine/*')]);
    if (a?.vid && !a.all) return a;
    return (b?.t || 0) > (a?.t || 0) ? b : a || { vid: null, t: 0 };
  }
  // zal bo'sh turgan bo'lsa, birinchi kirgan odam uchun kino boshidan boshlanadi (kafega chiqib kelgan uchun emas)
  async function cineSeen(room, id, entered, now) {
    const [c, seen] = await Promise.all([cineOf(room), store.getJSON('cs/' + room)]);
    if (entered && c.vid && (!seen || seen.vid !== c.vid || now - seen.t > EMPTY_MS) && !(await peersExcept(room, id, now)).some(p => p.pl === 'c'))
      await store.setJSON('cine/' + room, { ...c, paused: false, pos: 0, start: now + CURTAIN, t: Math.max(now, (c.t || 0) + 1) });
    if (!seen || seen.vid !== c.vid || now - seen.t > 60000) await store.setJSON('cs/' + room, { t: now, vid: c.vid });
  }
  const snowOf = f => f.some(e => e.type === 'snow' && e.on);
  async function fxSince(room, since) {
    const f = (await store.getJSON('fx/' + room)) || [];
    return { fx: f.filter(e => e.type !== 'snow' && e.t > (+since || 0)), snow: snowOf(f) };
  }
  async function chatSince(room, since) {
    const c = (await store.getJSON('chat/' + room)) || [];
    return c.filter(m => m.t > (+since || 0));
  }

  // guruhning doimiy holati: yurakcha va izohlar, natijalar, qorbobo, musiqa avtomati
  const queues = new Map(); // bir vaqtda kelgan ikki yozuv bir-birini o'chirib yubormasin
  function lock(k, fn) {
    const p = (queues.get(k) || Promise.resolve()).then(fn), q = p.catch(() => {});
    queues.set(k, q); q.then(() => { if (queues.get(k) === q) queues.delete(k); });
    return p;
  }
  const loadRoom = async room => (await store.getJSON('rm/' + room)) || { v: 0 };
  const editRoom = (room, fn) => lock('rm/' + room, async () => {
    const d = await loadRoom(room), err = await fn(d);
    if (err) return { err, d };
    d.v++; await store.setJSON('rm/' + room, d); return { d };
  });
  function roomView(d, uid) {
    const fb = {};
    for (const [k, f] of Object.entries(d.fb || {})) fb[k] = { l: (f.l || []).length, me: (f.l || []).includes(uid), c: (f.c || []).map(({ i, n, t, x }) => ({ i, n, t, x })) };
    return { v: d.v, fb, man: d.man || { n: 0, at: 0, tot: 0 }, juke: d.juke || null, jukeg: d.jukeg || null, dn: d.dn || 0, hi: Object.fromEntries(Object.entries(d.hi || {}).map(([k, h]) => [k, { n: h.n, by: h.by }])) };
  }
  const tableOf = s => (s >= 60 && s < 76 ? Math.floor((s - 60) / 4) : -1);

  /* ---------- mafiya: rollar faqat serverda, har kimga o'ziga tegishlisi yuboriladi ---------- */
  const MF = { min: 5, max: 12, night: 40000, nightMin: 6000, day: 75000, vote: 35000, gone: 25000 };
  const mfSeat = s => s >= 130 && s < 142;
  const mfOn = g => !!g && g.ph !== 'end';
  const mfAlive = (g, r) => g.P.map((p, i) => i).filter(i => g.P[i].a && (!r || g.P[i].r === r));
  const mfTop = (votes, tie) => { // eng ko'p ovoz olgan; teng bo'lsa: tie — tasodifiy, aks holda hech kim
    const c = new Map(); for (const v of votes) c.set(v, (c.get(v) || 0) + 1);
    const m = Math.max(0, ...c.values()), L = [...c].filter(x => x[1] === m).map(x => x[0]);
    return !m ? null : L.length === 1 ? L[0] : tie ? L[crypto.randomInt(L.length)] : null;
  };
  function mfPhase(g, ph, now) { g.ph = ph; g.at = now; g.end = now + (MF[ph] || 0); g.act = {}; g.rd = []; }
  function mfWin(g, now) {
    const m = mfAlive(g, 'm').length, all = mfAlive(g).length, w = !m ? 'c' : m >= all - m ? 'm' : '';
    if (w) { mfPhase(g, 'end', now); g.win = w; } return !!w;
  }
  const mfOut = (g, i, why) => { g.P[i].a = 0; g.log.push({ k: why, i, r: g.P[i].r }); };
  // vaqti kelgan bo'lsa, o'yinni keyingi bosqichga o'tkazadi; o'zgarsa — true
  function mfTick(g, now, live) {
    if (!mfOn(g)) return false;
    let ch = false;
    for (const i of mfAlive(g)) {
      if (live.has(g.P[i].id)) { if (g.gone[i]) { delete g.gone[i]; ch = true; } }
      else if (!g.gone[i]) { g.gone[i] = now; ch = true; }
      else if (now - g.gone[i] > MF.gone) { mfOut(g, i, 'left'); ch = true; if (mfWin(g, now)) return true; }
    }
    const al = mfAlive(g), late = now >= g.end, did = L => L.every(i => g.act[i] !== undefined || g.gone[i]);
    if (g.ph === 'night' && (late || now - g.at > MF.nightMin && did(al.filter(i => g.P[i].r !== 'c')))) {
      const v = mfTop(mfAlive(g, 'm').map(i => g.act[i]).filter(x => x !== undefined), true), d = mfAlive(g, 'd').map(i => g.act[i]);
      if (v === null) g.log.push({ k: 'calm' }); else if (d.includes(v)) g.log.push({ k: 'saved' }); else mfOut(g, v, 'night');
      if (!mfWin(g, now)) mfPhase(g, 'day', now); return true;
    }
    if (g.ph === 'day' && (late || al.every(i => g.rd.includes(i) || g.gone[i]))) { mfPhase(g, 'vote', now); return true; }
    if (g.ph === 'vote' && (late || did(al))) {
      const v = mfTop(al.map(i => g.act[i]).filter(x => x !== undefined), false);
      if (v === null || v < 0) g.log.push({ k: 'none' }); else mfOut(g, v, 'vote');
      if (!mfWin(g, now)) { g.n++; mfPhase(g, 'night', now); } return true;
    }
    return ch;
  }
  function mfView(g, u) {
    if (!g) return null;
    const i = g.P.findIndex(p => p.u === u), me = g.P[i], open = g.ph === 'end' || me && !me.a, mates = me?.r === 'm';
    return { v: g.v, id: g.id, ph: g.ph, n: g.n, end: g.end, i, r: me?.r || '', win: g.win || '', log: g.log.slice(-6), rd: g.rd.length, ready: g.rd.includes(i),
      act: g.act[i] ?? null, chk: me?.r === 'k' ? g.chk : [],
      P: g.P.map((p, j) => ({ id: p.id, n: p.n, a: p.a, r: open || !p.a || j === i || mates && p.r === 'm' ? p.r : '',
        // ovozlar ochiq; tundagi tanlov faqat mafiyaning o'ziga ko'rinadi
        t: g.ph === 'vote' || g.ph === 'night' && mates && p.r === 'm' ? g.act[j] ?? null : null })) };
  }
  const editMf = (room, fn) => lock('mf/' + room, async () => { const g = await store.getJSON('mf/' + room), r = await fn(g); if (r?.g) { r.g.v = (g?.v || 0) + 1; await store.setJSON('mf/' + room, r.g); } return r?.err ? r : { g: r?.g || g }; });
  async function mfPoll(room, id, u, peers, now) {
    const g = await store.getJSON('mf/' + room); if (!g) return null;
    const live = new Set([id, ...peers.filter(p => p.pl === 'g').map(p => p.id)]);
    const step = x => { const me = x.P.find(p => p.u === u); let c = false; if (me && me.id !== id) { me.id = id; c = true; } return mfTick(x, now, live) || c; };
    if (!mfOn(g) || !step(structuredClone(g))) return mfView(g, u);
    return mfView((await editMf(room, x => x && step(x) ? { g: x } : {})).g, u);
  }
  async function mfStart(room, id, now) {
    const raw = (await Promise.all((await store.list(`p/${room}/`)).map(k => store.getJSON(k).catch(() => null)))).filter(p => p && now - p.t < FRESH_MS && p.pl === 'g' && mfSeat(p.s) && p.u);
    const L = raw.filter((p, i) => raw.findIndex(q => q.u === p.u) === i).sort((a, b) => a.s - b.s).slice(0, MF.max);
    return editMf(room, old => {
      if (mfOn(old)) return { err: 'busy', g0: old };
      if (!L.some(p => p.id === id)) return { err: 'seat' };
      if (L.length < MF.min) return { err: 'few' };
      const m = L.length < 7 ? 1 : L.length < 10 ? 2 : 3, R = L.map((_, i) => i < m ? 'm' : i === m ? 'd' : i === m + 1 ? 'k' : 'c');
      for (let i = R.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [R[i], R[j]] = [R[j], R[i]]; }
      const g = { id: rid(4), n: 1, P: L.map((p, i) => ({ u: p.u, id: p.id, n: p.name, r: R[i], a: 1 })), log: [], chk: [], gone: {}, win: '' };
      mfPhase(g, 'night', now); return { g };
    });
  }

  async function handle(req) {
    const url = new URL(req.url);
    const p = url.pathname;
    const now = Date.now();
    const body = async () => { try { return await req.json(); } catch { return {}; } };
    try {
      if (req.method === 'GET' && p.startsWith('/uploads/')) {
        const name = p.slice(9);
        if (!/^[a-f0-9]{16}(\.(png|jpg|gif|webp)|\.\d\.mp3)$/.test(name)) return json({ error: 'not_found' }, 404);
        const img = await store.getBin('img/' + name);
        if (!img) return json({ error: 'not_found' }, 404);
        return new Response(img.data, { headers: { 'content-type': img.type || MIME[name.split('.').pop()], 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } });
      }
      if (!p.startsWith('/api/')) return json({ error: 'not_found' }, 404);
      const route = req.method + ' ' + p.slice(5);

      if (route === 'GET info') {
        return json({ urls: opts.urls ? opts.urls(req) : [url.origin], hosted: !opts.urls, admin: !!opts.password() });
      }

      if (route === 'POST join') {
        const b = await body();
        const room = roomOf(b.room);
        if (!room) return json({ error: 'room' }, 400);
        const gate = await lock('gr/' + room, async () => {
          const g = await gateOf(room);
          if (g || !okUid(b.uid)) return g;
          const ng = { open: false, owner: b.uid, name: clean(b.name, 24) || 'Mehmon', at: now };
          await store.setJSON('gr/' + room, ng); return ng;
        });
        if (!mayEnter(gate, b.uid, req)) return json({ error: 'closed' }, 403);
        const id = rid();
        const me = { id, name: clean(b.name, 24) || 'Mehmon', color: okColor(b.color), ch: okChar(b.ch), g: b.g ? 1 : 0, x: coord(b.x, 0), z: coord(b.z, 0), r: 0, w: 0, s: -1, pl: placeOf(b.pl), it: b.it & 15, u: okUid(b.uid) ? b.uid : '', ad: isAdmin(req) ? 1 : 0, look: null, t: now };
        await store.setJSON(`p/${room}/${id}`, me);
        const [peers, chat, arts, { snow }] = await Promise.all([peersExcept(room, id, now), chatSince(room, 0), loadArts(), fxSince(room, now)]);
        return json({ id, key: peerKey(room, id), peers, chat, arts: visible(arts.list, room), artsV: arts.v, set: setFor(arts, room), snow, open: !!gate?.open, now });
      }

      if (route === 'POST poll') {
        const b = await body();
        if (!okPeer(b)) return json({ error: 'gone' }, 403);
        const room = roomOf(b.room);
        const [was, gate] = await Promise.all([store.getJSON(`p/${room}/${b.id}`), gateOf(room)]), old = was || {};
        if (!mayEnter(gate, b.uid, req)) { if (was) await store.del(`p/${room}/${b.id}`); return json({ error: 'closed' }, 403); }
        const me = {
          id: b.id, name: clean(b.name, 24) || old.name || 'Mehmon', color: okColor(b.color || old.color), ch: okChar(b.ch || old.ch), g: b.g ? 1 : 0,
          x: coord(b.x, old.x || 0), z: coord(b.z, old.z || 0),
          r: Number.isFinite(+b.r) ? Math.max(-7, Math.min(7, Math.round(+b.r * 1000) / 1000)) : 0,
          w: b.w ? 1 : 0, s: seatNo(b.s), pl: placeOf(b.pl), it: b.it & 15, em: int(b.em, 8000), sc: int(b.sc, 9999), wr: int(b.wr, 127), od: orderOf(b.od), br: int(b.br, 100), sd: int(b.sd, 3), on: hexId(b.on), vx: coord(b.vx, 0), vz: coord(b.vz, 0), vc: hexId(b.vc), vm: b.vm ? 1 : 0, u: okUid(b.uid) ? b.uid : '', ad: isAdmin(req) ? 1 : 0, look: typeof b.look === 'string' ? b.look.slice(0, 32) : null, t: now,
        };
        if (me.pl === 'c') await cineSeen(room, b.id, old.pl !== 'c', now);
        const [, peers, chat, arts, { fx, snow }, cine, rd, game] = await Promise.all([store.setJSON(`p/${room}/${b.id}`, me), peersExcept(room, b.id, now), chatSince(room, b.since), loadArts(), fxSince(room, b.fxSince), me.pl === 'c' ? cineOf(room) : null, loadRoom(room), tableOf(me.s) >= 0 ? store.getJSON(`gm/${room}/${tableOf(me.s)}`) : null]);
        const out = { peers, chat, fx, snow, open: !!gate?.open, artsV: arts.v, now };
        if (me.pl === 'c') out.cine = cine;
        if (me.vc) out.vox = await voiceFor(room, b.id, b.vt, now);
        if (b.rv !== rd.v) out.rs = roomView(rd, b.uid);
        if (tableOf(me.s) >= 0) out.game = game;
        if (me.pl === 'g') out.mf = await mfPoll(room, b.id, me.u, peers, now);
        if (b.artsV !== arts.v) { out.arts = visible(arts.list, room); out.set = setFor(arts, room); }
        return json(out);
      }

      if (route === 'POST leave') {
        const b = await body();
        if (okPeer(b)) { await store.del(`p/${roomOf(b.room)}/${b.id}`); await dropVoice(roomOf(b.room), b.id); }
        return json({ ok: true });
      }

      if (route === 'POST voice') {
        const b = await body();
        if (!(await inRoom(b))) return json({ error: 'gone' }, 403);
        const room = roomOf(b.room), to = hexId(b.to);
        if (!to || to === b.id || !['o', 'a'].includes(b.k) || !hexId(b.n) || !hexId(b.vc) || typeof b.sdp !== 'string' || !b.sdp.startsWith('v=0') || b.sdp.length > 16000) return json({ error: 'voice' }, 400);
        const [me, q] = await Promise.all([store.getJSON(`p/${room}/${b.id}`), store.getJSON(`p/${room}/${to}`)]);
        if (!me || !q || now - q.t > FRESH_MS) return json({ error: 'left' }, 410);
        await store.setJSON(`v/${room}/${to}/${b.id}`, { f: b.id, k: b.k, n: b.n, vc: b.vc, sdp: b.sdp, t: now });
        return json({ ok: true });
      }

      if (route === 'POST chat') {
        const b = await body();
        if (!(await inRoom(b))) return json({ error: 'gone' }, 403);
        const room = roomOf(b.room);
        const text = clean(b.text, 200);
        if (!text) return json({ error: 'empty' }, 400);
        const p = (await store.getJSON(`p/${room}/${b.id}`)) || {};
        if (p.pl === 'g') { // mafiyada: tunda hamma uxlaydi, o'yindan chiqqanlar gapirmaydi
          const g = await store.getJSON('mf/' + room), q = mfOn(g) && g.P.find(x => x.u === p.u);
          if (q && (!q.a || g.ph === 'night')) return json({ error: 'mafiya' }, 409);
        }
        const m = { id: b.id, name: p.name || 'Mehmon', color: p.color || '#2f9fdc', text, t: now };
        const c = (await store.getJSON('chat/' + room)) || [];
        c.push(m); while (c.length > 60) c.shift();
        await store.setJSON('chat/' + room, c);
        return json({ ok: true, t: now });
      }

      // admin sayti uchun: hamma guruhlar, ruxsati, ichidagilar va kinosi
      if (route === 'GET groups') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const [gk, ck, pk, rk, arts, allCine] = await Promise.all([store.list('gr/'), store.list('cine/'), store.list('p/'), store.list('rm/'), loadArts(), cineOf('*')]);
        const gates = new Map(await Promise.all(gk.map(async k => [k.slice(3), await store.getJSON(k)])));
        const live = new Set(pk.map(k => k.split('/')[1])), films = new Set(ck.map(k => k.slice(5)));
        const known = new Set([...films, ...rk.map(k => k.slice(3)), ...Object.keys(arts.sets || {}), ...arts.list.map(a => a.room)].filter(roomOf));
        const wait = r => { const g = gates.get(r); return !!g && !g.open && !!g.owner && !g.off; };
        const names = [...new Set([...gates.keys(), ...known, ...live])].filter(roomOf).sort((a, b) => wait(b) - wait(a) || (gates.get(b)?.at || 0) - (gates.get(a)?.at || 0));
        const rows = await Promise.all(names.slice(0, 300).map(async r => {
          const g = gates.get(r), [c, ps] = await Promise.all([films.has(r) ? cineOf(r) : allCine, live.has(r) ? peersExcept(r, '', now) : []]);
          return { room: r, open: !!g?.open, wait: wait(r), by: g?.name || '', at: g?.at || 0, who: ps.map(p => p.name), del: !!g && !g.open && !known.has(r), vid: c.vid, all: !!c.all };
        }));
        return json({ groups: rows.filter(r => r.who.length || gates.has(r.room) || known.has(r.room)), all: allCine.vid });
      }

      // guruhni ochish (do'stlar kira oladi), yopish va ro'yxatdan olib tashlash
      if (route === 'POST group') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const b = await body(), room = roomOf(b.room);
        if (!room) return json({ error: 'room' }, 400);
        if (!['open', 'close', 'del'].includes(b.act)) return json({ error: 'act' }, 400);
        return lock('gr/' + room, async () => {
          const g = (await gateOf(room)) || { owner: '', name: '', at: now };
          if (b.act === 'del') await store.del('gr/' + room);
          else await store.setJSON('gr/' + room, { ...g, open: b.act === 'open', off: b.act === 'close' });
          if (b.act !== 'open') for (const k of await store.list(`p/${room}/`)) {
            const p = await store.getJSON(k);
            if (p && !p.ad && (b.act === 'del' || !g.owner || p.u !== g.owner)) { await store.del(k); await dropVoice(room, p.id); }
          }
          return json({ ok: true });
        });
      }

      // kinoteatr ekrani: start — video 0-soniyasi to'g'ri keladigan server vaqti, shunda hamma bir joyni ko'radi
      if (route === 'POST cine') {
        const b = await body();
        // kino qo'yish, olib tashlash va boshidan boshlash — faqat admin; pauza — guruhdagi har kim
        const adminAct = ['set', 'stop', 'restart'].includes(b.act);
        if (adminAct ? !isAdmin(req) : !(await inRoom(b))) return json({ error: adminAct ? 'admin' : 'gone' }, adminAct ? 401 : 403);
        const room = adminAct && b.all ? '*' : roomOf(b.room);
        if (!room) return json({ error: 'room' }, 400);
        let c = await cineOf(room);
        const t = Math.max(now, (c.t || 0) + 1);
        if (b.act === 'set') {
          if (!/^[\w-]{11}$/.test(String(b.vid || ''))) return json({ error: 'vid' }, 400);
          c = { vid: b.vid, start: now + CURTAIN, paused: false, pos: 0, by: 'Admin', t };
          if (room === '*') c.all = true;
        } else if (b.act === 'stop') c = { vid: null, t };
        else if (!c.vid) return json({ error: 'empty' }, 409);
        else if (b.act === 'pause') { if (!c.paused) c = { ...c, paused: true, pos: Math.max(0, now - c.start) / 1000, t }; }
        else if (b.act === 'play') { if (c.paused) c = { ...c, paused: false, start: now - c.pos * 1000, t }; }
        else if (b.act === 'restart') c = { ...c, paused: false, pos: 0, start: now + CURTAIN, t };
        else return json({ error: 'act' }, 400);
        await store.setJSON('cine/' + room, c);
        return json({ ok: true, cine: c, now });
      }

      // effektlar (masalan, Y tugmasi bilan chiqadigan sharlar) — hamma ko'rishi uchun
      if (route === 'POST fx') {
        const b = await body();
        if (!(await inRoom(b))) return json({ error: 'gone' }, 403);
        const room = roomOf(b.room);
        if (!['balloons', 'pop', 'snow', 'ball', 'photo', 'fire', 'gold', 'feed', 'push', 'sea'].includes(b.type)) return json({ error: 'type' }, 400);
        const f = ((await store.getJSON('fx/' + room)) || []).filter(e => now - e.t < 120000 || e.type === 'snow');
        if (f.some(e => e.id === b.id && e.type === b.type && now - e.t < (b.type === 'ball' ? 500 : 1000))) return json({ error: 'too_fast' }, 429);
        const e = { id: b.id, type: b.type, pl: placeOf(b.pl), x: coord(b.x, 0), z: coord(b.z, 0), seed: (+b.seed >>> 0) || 1, t: now };
        if (b.type === 'snow') { e.on = !!b.on; const i = f.findIndex(x => x.type === 'snow'); if (i >= 0) f.splice(i, 1); }
        if (b.type === 'ball' || b.type === 'push') { e.x2 = coord(b.x2, 0); e.z2 = coord(b.z2, 0); e.hit = /^[a-f0-9]{16}$/.test(b.hit || '') ? b.hit : ''; }
        f.push(e); while (f.length > 60) f.splice(f[0].type === 'snow' ? 1 : 0, 1); // qor holati o'chib ketmasin
        await store.setJSON('fx/' + room, f);
        return json({ ok: true, t: now });
      }

      // guruh holatini o'zgartiradigan amallar
      if (route === 'POST act') {
        const b = await body();
        if (!(await inRoom(b)) || !okUid(b.uid)) return json({ error: 'gone' }, 403);
        const room = roomOf(b.room), n = ((await store.getJSON(`p/${room}/${b.id}`)) || {}).name || 'Mehmon';
        const u = b.uid;
        let fn = null;
        if (['like', 'comment', 'uncomment'].includes(b.act)) {
          if (b.act === 'uncomment' && !isAdmin(req)) return json({ error: 'admin' }, 401);
          const list = visible((await loadArts()).list, room);
          if (!list.some(a => a.id === b.art)) return json({ error: 'not_found' }, 404);
          const x = clean(b.text, 140);
          if (b.act === 'comment' && !x) return json({ error: 'empty' }, 400);
          fn = d => {
            const f = ((d.fb ||= {})[b.art] ||= {}); f.l ||= []; f.c ||= [];
            for (const k of Object.keys(d.fb)) if (!list.some(a => a.id === k)) delete d.fb[k]; // o'chirilgan rasmlarniki
            if (b.act === 'like') f.l = f.l.includes(u) ? f.l.filter(q => q !== u) : [...f.l, u].slice(-300);
            else if (b.act === 'comment') { if (f.c.some(c => c.u === u && now - c.t < 1500)) return 'too_fast'; f.c.push({ i: rid(4), u, n, t: now, x }); f.c = f.c.slice(-40); }
            else f.c = f.c.filter(c => c.i !== b.i);
          };
        } else if (b.act === 'snow') {
          fn = d => {
            const m = (d.man ||= { n: 0, at: 0, tot: 0 });
            if (m.n >= MAN_N) { if (now - m.at < MAN_REST) return 'done'; m.n = 0; }
            m.n++; m.at = now; if (m.n >= MAN_N) m.tot++;
          };
        } else if (b.act === 'score') {
          // guruh rekordi: faqat avvalgisidan katta natija yoziladi
          if (!ARCADE.includes(b.g) || !Number.isInteger(b.n) || b.n < 1 || b.n > 999999) return json({ error: 'score' }, 400);
          fn = d => { const h = (d.hi ||= {}); if ((h[b.g]?.n || 0) >= b.n) return 'low'; h[b.g] = { n: b.n, by: n, t: now }; };
        } else if (b.act === 'juke') {
          const set = setFor(await loadArts(), room), syn = { syn1: 'Arkada', syn2: 'Disko', syn3: 'Sokin tun', syn4: 'Mafiya kechasi' }[b.song], song = syn ? { id: b.song, of: 0, name: syn } : b.song ? [...set.juke, set.music].find(x => x && x.id === b.song) : null;
          if (b.song && !song) return json({ error: 'not_found' }, 404);
          fn = d => { d[b.pl === 'g' ? 'jukeg' : 'juke'] = song ? { id: song.id, of: song.of, name: song.name, t: now, by: n } : null; };
        } else return json({ error: 'act' }, 400);
        const { err, d } = await editRoom(room, fn);
        if (err) return json({ error: err }, 409);
        return json({ ok: true, rs: roomView(d, u), now });
      }

      if (route === 'POST mafia') {
        const b = await body();
        if (!(await inRoom(b)) || !okUid(b.uid)) return json({ error: 'gone' }, 403);
        const room = roomOf(b.room);
        if (b.act === 'start') { const r = await mfStart(room, b.id, now); return r.err ? json({ error: r.err }, 409) : json({ ok: true, mf: mfView(r.g, b.uid) }); }
        const r = await editMf(room, g => {
          if (!mfOn(g) || b.ph !== g.ph || b.n !== g.n) return { err: 'late' };
          const i = g.P.findIndex(p => p.u === b.uid), me = g.P[i], t = b.t;
          if (!me?.a) return { err: 'out' };
          if (b.act === 'ready') { if (g.ph !== 'day') return { err: 'late' }; if (!g.rd.includes(i)) g.rd.push(i); return { g }; }
          if (b.act !== 'pick' || !Number.isInteger(t) || !(g.ph === 'vote' && t === -1) && !g.P[t]?.a) return { err: 'pick' };
          if (g.ph === 'vote') { if (t === i) return { err: 'pick' }; g.act[i] = t; return { g }; }
          if (g.ph !== 'night' || me.r === 'c') return { err: 'pick' };
          if (me.r === 'm' && g.P[t].r === 'm') return { err: 'pick' };
          if (me.r === 'k') { if (t === i || g.act[i] !== undefined) return { err: 'pick' }; g.chk.push({ i: t, m: g.P[t].r === 'm' ? 1 : 0 }); }
          g.act[i] = t; return { g };
        });
        return r.err ? json({ error: r.err }, 409) : json({ ok: true, mf: mfView(r.g, b.uid) });
      }

      // kafe stolidagi o'yinlar: xo — X va O, sh — shashka
      if (route === 'POST game') {
        const b = await body();
        if (!(await inRoom(b))) return json({ error: 'gone' }, 403);
        const room = roomOf(b.room), tb = tableOf(b.s);
        if (tb < 0) return json({ error: 'table' }, 400);
        const key = `gm/${room}/${tb}`;
        return lock(key, async () => {
          const g = await store.getJSON(key), who = (await peersExcept(room, b.id, now)).filter(p => tableOf(p.s) === tb);
          const here = id => id === b.id || who.some(p => p.id === id);
          if (b.act === 'start') {
            if (g && g.w < 0 && g.p.every(here) && now - g.mt < 300000) return json({ error: 'busy', game: g }, 409);
            if (!who.length) return json({ error: 'alone' }, 409);
            // raqib — oldingi o'yindagi sherik, bo'lmasa stoldagi birinchi mehmon
            const op = who.find(p => g?.p.includes(p.id)) || who[0], mine = (await store.getJSON(`p/${room}/${b.id}`)) || {};
            const two = [{ id: b.id, n: mine.name || 'Mehmon' }, { id: op.id, n: op.name }];
            if (g ? g.p[0] === b.id : Math.random() < .5) two.reverse(); // birinchi yurish almashib turadi
            const kind = b.g === 'sh' ? 'sh' : 'xo';
            const ng = { g: kind, p: two.map(x => x.id), n: two.map(x => x.n), b: kind === 'sh' ? SH_START : '.........', t: 0, w: -1, f: -1, v: 1, at: now, mt: now };
            await store.setJSON(key, ng); return json({ ok: true, game: ng });
          }
          const i = g ? g.p.indexOf(b.id) : -1;
          if (i < 0 || g.w >= 0) return json({ error: 'over', game: g }, 409);
          if (b.act === 'resign') { g.w = 1 - i; g.v++; g.mt = now; }
          else {
            const ok = g.g === 'sh' ? /^[.wbWB]{64}$/ : /^[.xo]{9}$/;
            if (g.t !== i || b.v !== g.v || !ok.test(b.b || '')) return json({ error: 'turn', game: g }, 409);
            Object.assign(g, { b: b.b, t: b.t === 1 ? 1 : 0, w: [0, 1, 2].includes(b.w) ? b.w : -1, f: Number.isInteger(b.f) && b.f >= 0 && b.f < 64 ? b.f : -1, v: g.v + 1, mt: now });
          }
          await store.setJSON(key, g); return json({ ok: true, game: g });
        });
      }

      // mehmon chizgan rasm: admin tasdiqlamaguncha faqat admin ro'yxatida turadi
      if (route === 'POST draw') {
        const b = await body();
        if (!(await inRoom(b)) || !okUid(b.uid)) return json({ error: 'gone' }, 403);
        const room = roomOf(b.room), m = /^data:image\/(?:jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(b.img || '');
        const buf = m ? new Uint8Array(Buffer.from(m[1], 'base64')) : null, ext = buf && imageExt(buf);
        if (!['png', 'jpg'].includes(ext) || buf.length > 2 * 1024 * 1024) return json({ error: 'Rasm noto\'g\'ri yoki juda katta' }, 400);
        const n = ((await store.getJSON(`p/${room}/${b.id}`)) || {}).name || 'Mehmon';
        return lock('dr/' + room, async () => {
          const L = (await store.getJSON('dr/' + room)) || [];
          if (L.filter(x => x.u === b.uid).length >= 5 || L.length >= 40) return json({ error: 'Avvalgi chizmalaringizni admin hali ko\'rmadi. Birozdan keyin yuboring.' }, 409);
          const id = rid(), file = `${id}.${ext}`;
          await store.setBin('img/' + file, buf, MIME[ext]);
          L.push({ id, file, u: b.uid, n, title: clean(b.title, 80), t: now });
          await store.setJSON('dr/' + room, L);
          await editRoom(room, d => { d.dn = L.length; });
          return json({ ok: true });
        });
      }
      if (route === 'GET drawings') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const keys = await store.list('dr/');
        const all = await Promise.all(keys.map(async k => ((await store.getJSON(k)) || []).map(({ u, ...x }) => ({ ...x, room: k.slice(3) }))));
        return json({ list: all.flat().sort((a, b) => a.t - b.t) });
      }
      if (route === 'POST drawing') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const b = await body(), room = roomOf(b.room);
        if (!room) return json({ error: 'room' }, 400);
        return lock('dr/' + room, async () => {
          const L = (await store.getJSON('dr/' + room)) || [], x = L.find(q => q.id === b.id);
          if (!x) return json({ error: 'not_found' }, 404);
          if (b.ok) {
            const arts = await loadArts();
            arts.list.push({ id: x.id, file: x.file, title: x.title || 'Chizma', note: clean('Chizdi: ' + x.n, 120), slot: freeSlot(arts.list, null, room), at: now, room });
            await saveArts(arts);
          } else await store.delBin('img/' + x.file).catch(() => {});
          const rest = L.filter(q => q !== x);
          await store.setJSON('dr/' + room, rest);
          await editRoom(room, d => { d.dn = rest.length; });
          return json({ ok: true });
        });
      }

      if (route === 'POST login') {
        if (!opts.password()) return json({ error: 'no_password' }, 503);
        const b = await body();
        const okLogin = safeEq(String(b.login || '').trim().toLowerCase(), adminLogin()), okPass = safeEq(String(b.password || ''), opts.password());
        if (!okLogin || !okPass) { await new Promise(q => setTimeout(q, 700)); return json({ error: 'wrong' }, 401); } // parolni tez-tez terib topish qiyinlashsin
        return json({ token: adminToken() });
      }

      if (route === 'POST upload') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const all = url.searchParams.get('all') === '1';
        const room = all ? null : roomOf(url.searchParams.get('room'));
        if (!all && !room) return json({ error: 'Guruh ID si noto\'g\'ri' }, 400);
        const buf = new Uint8Array(await req.arrayBuffer());
        if (buf.length > MAX_UPLOAD) return json({ error: 'Rasm 6 MB dan katta' }, 413);
        const sq = url.searchParams.get('slot');
        const a = await addImage(buf, { title: url.searchParams.get('title'), note: url.searchParams.get('note'), slot: sq === null || sq === '' ? null : +sq, room });
        if (!a) return json({ error: 'Faqat PNG, JPG, GIF yoki WEBP rasm' }, 400);
        return json({ ok: true, id: a.id, slot: a.slot });
      }

      if (route === 'POST music') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const q = url.searchParams, key = q.get('all') === '1' ? '*' : roomOf(q.get('room'));
        const id = q.get('id') || '', n = +q.get('n'), of = +q.get('of');
        if (!key) return json({ error: 'Guruh ID si noto\'g\'ri' }, 400);
        if (!/^[a-f0-9]{16}$/.test(id) || !Number.isInteger(of) || of < 1 || of > MAX_MUSIC_PARTS || !Number.isInteger(n) || n < 0 || n >= of) return json({ error: 'MP3 20 MB dan oshmasin' }, 400);
        const buf = new Uint8Array(await req.arrayBuffer());
        if (!buf.length || buf.length > 3 * 1024 * 1024) return json({ error: 'Fayl bo\'lagi noto\'g\'ri' }, 400);
        const id3 = buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33, sync = buf[0] === 0xff && (buf[1] & 0xe6) === 0xe2;
        if (n === 0 && !id3 && !sync) return json({ error: 'Bu MP3 fayl emas' }, 400);
        await store.setBin(`img/${id}.${n}.mp3`, buf, MIME.mp3);
        if (n < of - 1) return json({ ok: true });
        const arts = await loadArts();
        const sets = (arts.sets ||= {}), old = sets[key]?.music;
        if (q.get('juke') === '1') { // kafedagi musiqa avtomatiga
          const L = ((sets[key] ||= {}).juke ||= []);
          if (L.length >= 12) { await dropMusic({ id, of }); return json({ error: 'Avtomatga 12 tagacha qo\'shiq sig\'adi. Avval birini o\'chiring.' }, 409); }
          L.push({ id, of, name: clean(q.get('name'), 80) || 'Musiqa' });
          await saveArts(arts); return json({ ok: true });
        }
        sets[key] = { ...sets[key], music: { id, of, name: clean(q.get('name'), 80) || 'Musiqa' } };
        await saveArts(arts);
        if (old?.id !== id) await dropMusic(old);
        return json({ ok: true });
      }

      // admin sayti uchun: tanlangan guruhning (yoki '*' — hammaning) rasmlari va sozlamalari
      if (route === 'GET room') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const q = url.searchParams.get('room'), key = q === '*' ? '*' : roomOf(q);
        if (!key) return json({ error: 'room' }, 400);
        const arts = await loadArts();
        return json({ arts: visible(arts.list, key).map(({ source, ...a }) => a), set: setFor(arts, key) });
      }

      if (route === 'POST settings') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const b = await body(), key = b.all ? '*' : roomOf(b.room);
        if (!key) return json({ error: 'room' }, 400);
        if (b.statue !== undefined && !STATUES.includes(b.statue)) return json({ error: 'statue' }, 400);
        if (b.sea !== undefined && !SEASONS.includes(b.sea)) return json({ error: 'sea' }, 400);
        if (b.ny !== undefined && !(b.ny && ['auto', 'on', 'off'].includes(b.ny.m) && Number.isInteger(b.ny.p) && b.ny.p >= 0 && b.ny.p < 16)) return json({ error: 'ny' }, 400);
        const arts = await loadArts(), sets = (arts.sets ||= {});
        const s = (sets[key] ||= {});
        let old = null;
        if (b.statue) { if (key === '*') for (const x of Object.values(sets)) delete x.statue; s.statue = b.statue; }
        if (b.ny) { if (key === '*') for (const x of Object.values(sets)) delete x.ny; s.ny = { m: b.ny.m, p: b.ny.p }; }
        if (b.sea) { if (key === '*') for (const x of Object.values(sets)) delete x.sea; s.sea = b.sea; }
        if (b.music === null) { old = s.music; delete s.music; }
        if (b.jukeDel) { old = (s.juke || []).find(x => x.id === b.jukeDel) || null; s.juke = (s.juke || []).filter(x => x !== old); }
        await saveArts(arts);
        await dropMusic(old);
        return json({ ok: true, sea: s.sea });
      }

      // rasmni bitta guruhga yoki (room bo'lmasa) hammaga ko'rinadigan qilish
      if (route === 'POST move') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const b = await body();
        const room = b.room == null ? null : roomOf(b.room);
        if (b.room != null && !room) return json({ error: 'room' }, 400);
        const arts = await loadArts();
        const a = arts.list.find(x => x.id === b.id);
        if (!a) return json({ error: 'not_found' }, 404);
        if (room) a.room = room; else delete a.room;
        a.slot = freeSlot(arts.list.filter(x => x !== a), a.slot, room);
        await saveArts(arts);
        return json({ ok: true, slot: a.slot });
      }

      if (route === 'POST delete') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const b = await body();
        const gone = await removeArt(a => a.id === b.id);
        if (!gone.length) return json({ error: 'not_found' }, 404);
        if (opts.onDelete) await opts.onDelete(gone[0]);
        return json({ ok: true });
      }

      return json({ error: 'not_found' }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: 'server' }, 500);
    }
  }

  return { handle, addImage, removeArt, loadArts };
}

function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
