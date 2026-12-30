// WonderLand — umumiy API yadrosi.
// Bir xil kod kompyuterdagi serverda (server.mjs) ham, Netlify funksiyasida ham ishlaydi.
// "store" — saqlash joyi: lokalda papka/xotira, Netlify'da Netlify Blobs.
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { promisify } from 'node:util';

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
const seatNo = v => (Number.isInteger(v) && v >= 0 && v < 300 ? v : -1); // o'rindiq raqami, -1 — tik turibdi
// guruh ID si: har bir guruhning mehmonlari, suhbati va effektlari alohida saqlanadi
export const roomOf = v => { const s = String(v ?? '').trim().toLowerCase(); return /^[a-z0-9-]{3,20}$/.test(s) ? s : null; };
const placeOf = v => (['c', 'h', 'k', 'f', 'l', 'g', 'a', 'o', 's', 'q', 'z', 'p', 'r'].includes(v) ? v : 'm'); // m — muzey, c — kinoteatr, h — hovli, k — kafe, f — foye, l — kutubxona, g — Game zone, a — akvarium, o — kulgi xonasi, s — fasllar bog'i, q — karaoke, z — kosmos zali, p — attraksionlar bog'i, r — karting
const DOORS = ['c', 'h', 's', 'k', 'f', 'l', 'g', 'a', 'o', 'q', 'z', 'p', 'r']; // admin bloklashi mumkin bo'lgan xonalar (muzeyning o'zi doim ochiq)
// hovli yopiq bo'lsa tepalikka, foye yopiq bo'lsa undagi zallarga ham yo'l yo'q
const isShut = (shut, p) => shut.includes(p) || (p === 's' || p === 'r') && shut.includes('h') || ['l', 'g', 'a', 'o', 'q', 'z', 'p'].includes(p) && shut.includes('f');
// jadval va statistika Toshkent vaqti bilan yuradi (UTC+5, yozgi vaqt yo'q)
const TZ = 5 * 3600000, dayOf = t => new Date(t + TZ).toISOString().slice(0, 10);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/, mins = s => +s.slice(0, 2) * 60 + +s.slice(3);
const offHours = (h, now) => { if (!h) return false; const t = Math.floor((now + TZ) / 60000) % 1440, a = mins(h[0]), b = mins(h[1]); return a < b ? t < a || t >= b : t < a && t >= b; }; // 22:00–02:00 ham bo'ladi
const shutNow = (set, now) => DOORS.filter(p => set.shut.includes(p) || offHours(set.hours[p], now));
const KICK_MS = 300000; // chiqarilgan odam shuncha vaqt qayta kira olmaydi
const orderOf = v => (typeof v === 'string' && /^\d{13}:\d{1,2}(,\d{1,2}){0,3}$/.test(v) ? v : ''); // kafe buyurtmasi: vaqt:taom raqamlari
const hexId = v => (typeof v === 'string' && /^[a-f0-9]{16}$/.test(v) ? v : '');
const ARCADE = ['ilon', 'sakra', 'gisht', 'ikki']; // Game zone avtomatlari
const KAR = { k1: 74, k2: 95, k3: 115, k4: 83, k5: 74 }; // karaoke qo'shiqlari va davomiyligi (soniya, zaxirasi bilan)
const KARYT = 900000; // YouTube qo'shig'i ko'pi bilan 15 daqiqa band qiladi
// Tashqi saytdan JSON olish. Ba'zi hostinglarda IPv6 yo'q yoki ulanish sekin: oddiy fetch u yerda uzilib qoladi, shuning uchun avval IPv4
function getOnce(url, family, ms) {
  return new Promise((done, fail) => {
    const u = new URL(url), stop = why => { clearTimeout(t); q.destroy(); fail(Object.assign(new Error(why), { why })); };
    const q = (u.protocol === 'http:' ? http : https).get(u, { agent: false, headers: { accept: 'application/json' }, ...(family ? { family, autoSelectFamily: false } : {}) });
    const t = setTimeout(stop, ms, 'ETIMEDOUT');
    q.on('error', e => stop(e.code || 'uzildi'));
    q.on('response', r => { const a = []; r.on('data', x => a.push(x)); r.on('error', e => stop(e.code || 'uzildi')); r.on('end', () => { clearTimeout(t); let j = {}; try { j = JSON.parse(Buffer.concat(a).toString('utf8')); } catch {} done({ ok: r.statusCode >= 200 && r.statusCode < 300, status: r.statusCode, j }); }); });
  });
}
let ytWay = 0; // oxirgi marta ishlagan yo'l birinchi sinaladi
// video nomi va boshqa saytda ko'rsatish mumkinligi; YouTube javob bermasa, qo'shiq baribir qo'yiladi
async function ytInfo(v, name, web) { // name — ro'yxatda ko'ringan nomi, YouTube serverdan ochilmasa shu ishlatiladi
  const id = String(v); if (!/^[\w-]{11}$/.test(id)) return { error: 'vid' };
  const alt = clean(name, 80) || 'YouTube qo\'shig\'i'; if (web) return { id, name: alt };
  try {
    const r = await getOnce('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id), 4, 4000);
    if (r.ok) return { id, name: clean(r.j.title, 80) || 'YouTube qo\'shig\'i' };
    if (r.status === 401 || r.status === 403) return { error: 'embed' };
    if (r.status === 400 || r.status === 404) return { error: 'novid' };
  } catch {}
  return { id, name: alt };
}
// karaoke uchun YouTube qidiruvi: rasmiy API, kaliti admin saytida kiritiladi. Google kuniga 100 ta qidiruv beradi
const unEsc = t => String(t || '').replace(/&#(\d+);/g, (m, n) => (n < 1114112 ? String.fromCodePoint(+n) : '')).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
async function ytFind(api, key, q) {
  try {
    const p = new URLSearchParams({ part: 'snippet', type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true', safeSearch: 'strict', maxResults: '12', q, key });
    const ways = [[api, 4], [api === 'https://www.googleapis.com' ? 'https://youtube.googleapis.com' : api, 4], [api, 0]], log = [];
    let r; for (let i = 0; i < ways.length && !r; i++) { // ulanmasa keyingi yo'l; kalit logga yozilmaydi
      const k = (ytWay + i) % ways.length;
      try { r = await getOnce(`${ways[k][0]}/youtube/v3/search?${p}`, ways[k][1], 4500); ytWay = k; } catch (e) { log.push(e.why || 'xato'); console.error('youtube', new URL(ways[k][0]).host, log.at(-1)); }
    }
    if (!r) return { error: 'net', why: log.join(', ') };
    const j = r.j;
    if (r.ok) return { list: (j.items || []).filter(x => /^[\w-]{11}$/.test(x.id?.videoId)).map(x => ({ y: x.id.videoId, n: clean(unEsc(x.snippet?.title), 100) || 'YouTube', c: clean(unEsc(x.snippet?.channelTitle), 60) })) };
    const why = `${j.error?.status || ''} ${j.error?.errors?.[0]?.reason || ''} ${j.error?.message || ''}`;
    if (r.status === 429 || /quota|RESOURCE_EXHAUSTED|rateLimit/i.test(why)) return { error: 'quota' };
    if (/not been used|disabled|accessNotConfigured|SERVICE_DISABLED/i.test(why)) return { error: 'off' };
    return { error: r.status < 500 ? 'key' : 'net', why: 'Google ' + r.status };
  } catch (e) { return { error: 'net', why: e.message }; }
}
const int = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max ? v : 0);
const CURTAIN = 12500; // parda 10 soniyadan keyin ochiladi, yana 2,5 soniyadan keyin kino boshlanadi
const EMPTY_MS = 300000; // zal shuncha bo'sh tursa, keyingi kirganlarga kino boshidan qo'yiladi
const scrypt = promisify(crypto.scrypt);
const loginOf = v => { const s = String(v ?? '').trim().toLowerCase(); return /^[a-z0-9_-]{3,20}$/.test(s) ? s : null; };
const PLANS = [0, 1, 3, 24, 168, 720, 2160, 8760]; // ruxsat necha soatga beriladi, 0 — muddatsiz
// ruxsat qachongacha: aniq vaqt (till) yoki soat (hours, tugamagan muddat ustiga qo'shiladi). null — noto'g'ri
const tillOf = (b, cur, now) => (b.till !== undefined ? (Number.isInteger(b.till) && b.till > now && b.till < now + 5 * 366 * 86400000 ? b.till : null) : !PLANS.includes(b.hours) ? null : b.hours ? Math.max(now, cur || 0) + b.hours * 3600000 : 0);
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
 * opts: { password: () => string|undefined, login?: () => string|undefined, tgApi?: string, ytApi?: string, tgIps?: string[], urls?: (request) => [string] }
 */
export function createMuseum(store, opts) {
  const YT_API = opts.ytApi || 'https://www.googleapis.com', ytSeen = new Map(), ytCnt = new Map();
  const secret = () => opts.password() || 'pingvin-no-password';
  const sign = (what) => crypto.createHmac('sha256', secret()).update(what).digest('hex');
  const peerKey = (room, id) => sign('peer:' + room + ':' + id).slice(0, 32);
  const adminLogin = () => String(opts.login?.() || 'admin').trim().toLowerCase();
  const adminToken = () => sign('admin:v2:' + adminLogin());
  const isAdmin = req => !!opts.password() && safeEq(req.headers.get('x-admin') || '', adminToken());
  // foydalanuvchi hisobi: us/<login> = { login, name, tel, salt, hash, uid, at, ok, till, block, off, paid }.
  // Parol faqat scrypt izi bo'lib saqlanadi. Kalit (x-user) "salt" ga bog'langan: parol almashsa, eski kalitlar ishlamay qoladi
  // tr — bepul sinov: 0 — hali boshlanmagan (birinchi marta muzeyga kirganda boshlanadi), keyin tugash vaqti. tr yo'q — sinov berilmagan
  const onTrial = (a, now = Date.now()) => !a.ok && !a.off && !a.block && (a.tr === 0 || a.tr > now);
  const accState = (a, now = Date.now()) => (a.block ? 'block' : onTrial(a, now) ? 'ok' : !a.ok ? 'wait' : a.till && a.till <= now ? 'expired' : 'ok');
  const accTill = a => (a ? (a.ok ? a.till : a.tr) || 0 : 0);
  // login so'ralmaydi: telefon raqamning o'zi login bo'ladi. 90 123 45 67 va +998 90 123-45-67 — bitta raqam
  const phoneOf = v => { const s = String(v || '').trim(), d = s.replace(/\D/g, ''); return !/^[+\d\s().-]+$/.test(s) ? null : d.length === 9 ? '998' + d : d.length >= 10 && d.length <= 15 ? d : null; };
  const telKey = v => phoneOf(v) || String(v || '').trim().toLowerCase().replace(/^@/, '');
  const accToken = a => a.login + '.' + sign('acc:' + a.login + ':' + a.salt);
  const passHash = async (pass, salt) => (await scrypt(String(pass), salt, 32)).toString('hex');
  async function accOf(req) {
    const t = req.headers.get('x-user') || '', i = t.indexOf('.'), login = i > 0 && loginOf(t.slice(0, i));
    const a = login ? await store.getJSON('us/' + login) : null;
    return a && safeEq(t, accToken(a)) ? a : null;
  }
  // muzeyga faqat hisobi bor va admin ruxsat bergan odam kiradi; adminning o'ziga hisob shart emas
  const accDeny = (a, req) => (isAdmin(req) ? null : !a ? json({ error: 'login' }, 403) : accState(a) !== 'ok' ? json({ error: 'access' }, 403) : null);
  // faqat raqam yozilgan bo'lsa: 5000 -> 5 000 so'm
  const somOf = v => { const s = clean(v, 80), n = s.replace(/[\s.,]/g, ''); return /^\d{1,12}$/.test(n) ? n.replace(/\B(?=(\d{3})+$)/g, ' ') + " so'm" : s; };
  const payOf = async () => { const p = await store.getJSON('cfg/pay'); return { card: '', who: '', hours: 0, free: 10, ...p, price: somOf(p?.price) || "5 000 so'm" }; }; // kirish to'lovi: har bir odamdan bir marta
  // oxirgi marta muzeyda bo'lgan vaqti: ls/<login> = { t, room }. Hisobning o'zidan alohida turadi — admin ruxsatini tasodifan bosib yozmasin
  const seenAt = (acc, room, t) => (acc ? store.setJSON('ls/' + acc.login, { t, room }).catch(() => {}) : null);
  const accTries = new Map(); let regLog = [];
  const okPeer = b => !!roomOf(b.room) && typeof b.id === 'string' && /^[a-f0-9]{16}$/.test(b.id) && safeEq(String(b.key || ''), peerKey(roomOf(b.room), b.id));

  // guruhga ruxsat: gr/<guruh> = { open, block, owner, name, at, ban, mute }. Yangi guruh ochiq bo'ladi; admin yopsa, ichida
  // faqat birinchi kirgan odam (owner) qoladi. Hamma tekshiruv shu yerda — brauzerga ishonilmaydi.
  // vaqti tugagan guruh o'zi yopiladi (till)
  const gateOf = async room => { const g = await store.getJSON('gr/' + room); if (g?.open && g.till && g.till <= Date.now()) { g.open = false; g.off = true; } return g; };
  // odam admin saytida pid bilan yuritiladi: uid ning o'zi hech qayerga chiqmaydi (u birinchi kirgan odamning "kaliti")
  const pidOf = uid => (okUid(uid) ? sign('u:' + uid).slice(0, 16) : '');
  const live = x => (x && (!x.till || x.till > Date.now()) ? x : null); // till: 0 — muddatsiz
  // guruhda chiqarilganlar bo'lsa, o'zini tanitmagan brauzer ham kiritilmaydi
  const banOf = (g, uid) => { const b = g?.ban; if (!b || !Object.values(b).some(live)) return null; return okUid(uid) ? live(b[pidOf(uid)]) : { till: 0 }; };
  const muteOf = (g, uid) => live(g?.mute?.[pidOf(uid)]);
  const mayEnter = (g, uid, req) => isAdmin(req) || !g?.block && !banOf(g, uid) && (!!g?.open || !!g?.owner && okUid(uid) && g.owner === uid);
  const shut = (g, uid) => { const ban = !g?.block && banOf(g, uid); return json(ban ? { error: 'banned', till: ban.till } : { error: g?.block ? 'blocked' : 'closed' }, 403); }; // bloklangan guruhga birinchi kirgan odam ham kira olmaydi
  // guruh yopilsa, ichida qolib ketgan mehmonning eski kaliti ham ishlamaydi
  async function inRoom(b) {
    if (!okPeer(b)) return false;
    const room = roomOf(b.room), [g, p] = await Promise.all([gateOf(room), store.getJSON(`p/${room}/${b.id}`)]);
    if (okUid(p?.u)) b.uid = p.u; // odam brauzer aytgani bo'yicha emas, hisobi bo'yicha taniladi
    return !!p && (!!p.ad || !g?.block && !banOf(g, p.u) && (!!g?.open || !!g?.owner && p.u === g.owner));
  }

  // ruxsati olingan odam hamma guruhlardan darhol chiqariladi
  async function kickAcc(a) {
    await Promise.all((await store.list('p/')).map(async k => {
      const p = await store.getJSON(k).catch(() => null);
      if (p && !p.ad && p.u === a.uid) { await store.del(k); await dropVoice(k.split('/')[1], p.id); }
    }));
  }

  // guruhni butunlay o'chirish: ruxsati, rasmlari, chizmalari, musiqasi, kinosi, suhbati va natijalari
  async function dropRoom(room) {
    for (const k of ['gr/', 'rm/', 'cine/', 'cs/', 'fx/', 'chat/', 'mf/', 'hs/', 'kr/', 'st/']) await store.del(k + room);
    for (const k of ['p/', 'v/', 'gm/']) for (const x of await store.list(`${k}${room}/`)) await store.del(x);
    for (const x of (await store.getJSON('dr/' + room)) || []) await store.delBin('img/' + x.file).catch(() => {});
    await store.del('dr/' + room);
    for (const a of await removeArt(a => a.room === room)) if (opts.onDelete) await opts.onDelete(a);
    const arts = await loadArts(), s = arts.sets?.[room];
    if (s) { delete arts.sets[room]; await saveArts(arts); await dropMusic(s.music); for (const m of s.juke || []) await dropMusic(m); }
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
    return { juke, shut: own.shut || all.shut || [], hours: own.hours || all.hours || {}, bday: live(own.bday) || live(all.bday), ny: own.ny || all.ny || NY, sea: own.sea || all.sea || 'winter', statue: own.statue || all.statue || 'penguin', music: m ? { ...m, all: !own.music } : null };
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
      if (now - p.t < FRESH_MS) out.push({ id: p.id, name: p.name, color: p.color, ch: okChar(p.ch), g: p.g ? 1 : 0, x: p.x, z: p.z, r: p.r, w: p.w, s: seatNo(p.s), pl: placeOf(p.pl), it: p.it & 63, em: int(p.em, 8000), sc: int(p.sc, 9999), wr: int(p.wr, 127), od: orderOf(p.od), br: int(p.br, 100), sd: int(p.sd, 3), on: hexId(p.on), kt: int(p.kt, 4), kc: okColor(p.kc || p.color), kp: int(p.kp, 9999), vx: coord(p.vx, 0), vz: coord(p.vz, 0), vc: hexId(p.vc), vm: p.vm ? 1 : 0, look: p.look });
    }));
    return out;
  }
  // guruh ekrani: guruhning o'ziga qo'yilgan kino umumiysidan ustun, bo'lmasa eng oxirgi buyruq.
  // all — umumiy ('*') kino belgisi; guruh uni pauza qilsa, nusxasi ham umumiy bo'lib qoladi
  async function cineOf(room) {
    const [a, b] = await Promise.all([store.getJSON('cine/' + room), room === '*' ? null : store.getJSON('cine/*')]);
    if (a?.vid && !a.all && !a.pick) return a; // pick — mehmonlar tanlagan kino: admin keyin qo'ygan umumiy kino undan ustun
    return (b?.t || 0) > (a?.t || 0) ? b : a || { vid: null, t: 0 };
  }
  // zal bo'sh turgan bo'lsa, birinchi kirgan odam uchun kino boshidan boshlanadi (kafega chiqib kelgan uchun emas)
  async function cineSeen(room, id, entered, now) {
    const [c, seen] = await Promise.all([cineOf(room), store.getJSON('cs/' + room)]);
    if (entered && c.vid && (!seen || seen.vid !== c.vid || now - seen.t > EMPTY_MS) && !(await peersExcept(room, id, now)).some(p => p.pl === 'c'))
      await store.setJSON('cine/' + room, { ...c, end: false, paused: false, pos: 0, start: now + CURTAIN, t: Math.max(now, (c.t || 0) + 1) });
    if (!seen || seen.vid !== c.vid || now - seen.t > 60000) await store.setJSON('cs/' + room, { t: now, vid: c.vid });
  }
  const snowOf = f => f.some(e => e.type === 'snow' && e.on);
  async function fxSince(room, since) {
    const f = (await store.getJSON('fx/' + room)) || [];
    return { fx: f.filter(e => e.type !== 'snow' && e.t > (+since || 0)), snow: snowOf(f) };
  }
  async function chatSince(room, since) {
    const c = (await store.getJSON('chat/' + room)) || [];
    return c.filter(m => m.t > (+since || 0)).map(({ p, ...m }) => m); // p — yozgan odam, faqat adminga
  }

  // statistika: st/<guruh> = { d: { kun: { u: [odamlar], p: { xona: nechta kirish } } } }, 31 kun saqlanadi
  const count = (room, fn) => lock('st/' + room, async () => {
    const s = (await store.getJSON('st/' + room)) || { d: {} }, k = dayOf(Date.now()), d = (s.d[k] ||= { u: [], p: {} });
    if (fn(d) === false) return;
    for (const x of Object.keys(s.d).sort().slice(0, -31)) delete s.d[x];
    await store.setJSON('st/' + room, s);
  }).catch(e => console.error('statistika', e.message));

  /* ---------- Telegram: ruxsat so'ralganda adminning botiga xabar ---------- */
  // api.telegram.org ning asosiy manzili ba'zi hostinglardan ochilmaydi, shuning uchun zaxira manzillari ham sinaladi.
  // Sertifikat baribir api.telegram.org nomiga tekshiriladi: token begona serverga ketmaydi
  let tgGood = '';
  const tgOnce = (ip, token, method, data) => new Promise((done, fail) => {
    const u = new URL(`${opts.tgApi || 'https://api.telegram.org'}/bot${token}/${method}`), body = JSON.stringify(data || {});
    const q = (u.protocol === 'http:' ? http : https).request(u, {
      method: 'POST', agent: false, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      ...(ip ? { lookup: (h, o, cb) => (o.all ? cb(null, [{ address: ip, family: 4 }]) : cb(null, ip, 4)) } : {}),
    });
    let sent = false;
    const stop = why => { clearTimeout(t); q.destroy(); fail(Object.assign(new Error(why), { why, sent })); };
    let t = setTimeout(stop, 3500, 'ulanmadi'); // ulanishga 3,5 soniya, javobga yana 8 soniya
    q.on('socket', k => k.once(u.protocol === 'http:' ? 'connect' : 'secureConnect', () => { sent = true; clearTimeout(t); t = setTimeout(stop, 8000, 'javob yo\'q'); q.end(body); }));
    q.on('error', e => stop(e.code || 'uzildi'));
    q.on('response', r => { const a = []; r.on('data', x => a.push(x)); r.on('error', e => stop(e.code || 'uzildi')); r.on('end', () => { clearTimeout(t); try { done(JSON.parse(Buffer.concat(a).toString('utf8'))); } catch { stop(`noto'g'ri javob ${r.statusCode}`); } }); });
  });
  async function tgCall(token, method, data) {
    const all = opts.tgApi ? ['', ''] : ['', ...(opts.tgIps || ['149.154.167.220', '149.154.167.99'])], log = [];
    for (const ip of [...new Set([tgGood, ...all]), ...(opts.tgApi ? [''] : [])]) {
      try { const r = await tgOnce(ip, token, method, data); tgGood = ip; return r; } catch (e) {
        log.push(`${ip || 'asosiy'}: ${e.why || 'xato'}`); console.error('telegram', method, log.at(-1)); // token yozilmaydi
        if (e.sent && method === 'sendMessage') break; // xabar ketgan bo'lishi mumkin: ikki marta yuborilmasin
      }
    }
    return { ok: false, error_code: 0, why: log.join(', ') };
  }
  const knocked = new Map(); let tgLog = [];
  const knock = (room, text, origin) => ping(room, `${text}\nGuruh: ${room}\n\nRuxsat berish: ${origin}/admin?room=${room}`);
  async function ping(key, text) {
    const now = Date.now();
    tgLog = tgLog.filter(t => now - t < 3600000);
    if (tgLog.length >= 30 || now - (knocked.get(key) || 0) < 600000) return; // telefonni xabarga ko'mib tashlamasin
    const c = await store.getJSON('cfg/tg'); if (!c?.chat) return;
    if (knocked.size > 500) knocked.clear();
    knocked.set(key, now); tgLog.push(now);
    // Telegram sekin bo'lsa, mehmon eshik oldida uzoq kutib qolmasin
    await Promise.race([tgCall(c.token, 'sendMessage', { chat_id: c.chat, text: '🔔 ' + text, disable_web_page_preview: true }), new Promise(r => setTimeout(r, 4000))]);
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
    return { v: d.v, fb, man: d.man || { n: 0, at: 0, tot: 0 }, juke: d.juke || null, jukeg: d.jukeg || null, kar: d.kar || null, karl: d.karl || [], cinl: d.cinl || [], krec: (d.krec || []).map(x => ({ n: x.n, t: x.t })), dn: d.dn || 0, hi: Object.fromEntries(Object.entries(d.hi || {}).map(([k, h]) => [k, { n: h.n, by: h.by }])) };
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

  /* ---------- bekinmachoq: wait — yig'ilish, hide — yashirinish, seek — qidirish, end — natija ---------- */
  const HS = { wait: 180000, hide: 30000, seek: 180000, gone: 25000, max: 20, looks: 8, reach: 4.5 };
  const hsOn = g => !!g && (g.ph === 'hide' || g.ph === 'seek');
  const hsPhase = (g, ph, now) => { g.ph = ph; g.at = now; g.end = now + (HS[ph] || 0); };
  function hsWin(g, now) {
    const w = !g.P.some(p => !p.sk && !p.f && !p.out) ? 's' : !g.P.some(p => p.sk && !p.out) ? 'h' : '';
    if (w) { hsPhase(g, 'end', now); g.win = w; } return !!w;
  }
  function hsTick(g, now, live) {
    if (!g || g.ph === 'end') return false;
    let ch = false;
    for (const p of g.P) {
      if (p.out) continue;
      if (live.has(p.id)) { if (p.g) { delete p.g; ch = true; } }
      else if (!p.g) { p.g = now; ch = true; }
      else if (now - p.g > HS.gone) { p.out = 1; ch = true; }
    }
    if (g.ph === 'wait') {
      if (g.P.some(p => p.out)) g.P = g.P.filter(p => !p.out);
      if (!g.P.length || now >= g.end) { hsPhase(g, 'end', now); g.win = ''; return true; }
      return ch;
    }
    if (ch && hsWin(g, now)) return true;
    if (now >= g.end) { if (g.ph === 'hide') hsPhase(g, 'seek', now); else { hsPhase(g, 'end', now); g.win = 'h'; } return true; }
    return ch;
  }
  const hsView = (g, u) => g && { v: g.v, id: g.id, ph: g.ph, end: g.end, win: g.win || '', i: g.P.findIndex(p => p.u === u), P: g.P.map(p => ({ id: p.id, n: p.n, sk: p.sk || 0, f: p.f || 0, d: p.d || 0, out: p.out || 0 })) };
  const editHs = (room, fn) => lock('hs/' + room, async () => { const g = await store.getJSON('hs/' + room), r = await fn(g); if (r?.g) { r.g.v = (g?.v || 0) + 1; await store.setJSON('hs/' + room, r.g); } return r?.err ? r : { g: r?.g || g }; });
  async function hsPoll(room, id, u, peers, now) {
    const g = await store.getJSON('hs/' + room); if (!g || g.ph === 'end' && now - g.at > 60000) return null;
    const live = new Set([id, ...peers.map(p => p.id)]);
    // sahifani yangilagan odam o'z o'rniga qaytadi
    const step = x => { const me = u && x.P.find(p => p.u === u); let c = false; if (me && !me.out && me.id !== id && x.ph !== 'end') { me.id = id; c = true; } return hsTick(x, now, live) || c; };
    if (g.ph === 'end' || !step(structuredClone(g))) return hsView(g, u);
    return hsView((await editHs(room, x => x && step(x) ? { g: x } : {})).g, u);
  }

  /* ---------- karting poygasi: run — ketyapti (at — start vaqti), end — natija ---------- */
  const KR = { max: 8, lead: 7000, lim: 420000, after: 60000, gone: 8000, show: 30000 };
  function krTick(g, now, live) {
    if (!g || g.ph !== 'run') return false;
    let ch = false;
    for (const p of g.P) {
      if (p.t || p.out) continue;
      if (live.has(p.id)) { if (p.g) { delete p.g; ch = true; } }
      else if (!p.g) { p.g = now; ch = true; }
      else if (now - p.g > KR.gone) { p.out = 1; ch = true; }
    }
    const f = g.P.filter(p => p.t).map(p => p.t);
    if (!g.P.some(p => !p.t && !p.out) || now > g.at + KR.lim || f.length && now > g.at + Math.min(...f) + KR.after) { g.ph = 'end'; g.end = now; ch = true; }
    return ch;
  }
  const krView = g => g && { v: g.v, id: g.id, ph: g.ph, at: g.at, P: g.P.map(p => ({ id: p.id, n: p.n, c: p.c, t: p.t || 0, out: p.out || 0 })) };
  const editKr = (room, fn) => lock('kr/' + room, async () => { const g = await store.getJSON('kr/' + room), r = await fn(g); if (r?.g) { r.g.v = (g?.v || 0) + 1; await store.setJSON('kr/' + room, r.g); } return r?.err ? r : { g: r?.g || g }; });
  const drivers = (id, me, peers) => new Set([...(me?.kt ? [id] : []), ...peers.filter(p => p.pl === 'r' && p.kt).map(p => p.id)]);
  async function krPoll(room, id, me, peers, now) {
    const g = await store.getJSON('kr/' + room); if (!g || g.ph === 'end' && now - g.end > KR.show) return null;
    const live = drivers(id, me, peers);
    if (!krTick(structuredClone(g), now, live)) return krView(g);
    return krView((await editKr(room, x => krTick(x, now, live) ? { g: x } : {})).g);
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
        const { free, price } = await payOf();
        return json({ free, price, urls: opts.urls ? opts.urls(req) : [url.origin], hosted: !opts.urls, admin: !!opts.password() });
      }

      /* ---------- foydalanuvchi hisobi ---------- */
      if (route === 'POST register') {
        const b = await body(), login = b.login ? loginOf(b.login) : phoneOf(b.tel), name = clean(b.name, 24), tel = clean(b.tel, 40), pass = String(b.password || '');
        if (!login) return json({ error: b.login ? 'login' : 'tel' }, 400);
        if (!name || tel.length < 5) return json({ error: 'fields' }, 400);
        if (pass.length < 6 || pass.length > 100) return json({ error: 'pass' }, 400);
        regLog = regLog.filter(t => now - t < 600000);
        if (regLog.length >= 60) return json({ error: 'busy' }, 429); // ro'yxatni soxta hisoblar bilan to'ldirib tashlashmasin
        regLog.push(now);
        const salt = rid(16), hash = await passHash(pass, salt), { free } = await payOf();
        const r = await lock('us', async () => {
          const keys = await store.list('us/');
          if (keys.includes('us/' + login)) return { error: 'taken' };
          if (keys.length >= 3000) return { error: 'busy' };
          // shu brauzerda avval ochilgan guruhlar yo'qolmasin: eski belgisi hisobga o'tadi, faqat uni boshqa hisob olmagan bo'lsa
          const all = await Promise.all(keys.map(k => store.getJSON(k))), used = !okUid(b.uid) || all.some(a => a?.uid === b.uid);
          const a = { login, name, tel, salt, hash, uid: used ? rid() : b.uid, at: now, ok: false, till: 0 };
          if (free && !used && !all.some(x => x && telKey(x.tel) === telKey(tel))) a.tr = 0; // bepul sinov bitta brauzer va bitta raqamga bir marta
          await store.setJSON('us/' + login, a); return { a };
        });
        if (r.error) return json({ error: r.error }, r.error === 'taken' ? 409 : 429);
        await ping('us/' + login, `Yangi odam ro'yxatdan o'tdi: ${name}\nLogin: ${login}\nAloqa: ${tel}${r.a.tr === 0 ? `\nBepul sinov: ${free} daqiqa` : ''}\n\nRuxsat berish: ${url.origin}/admin#azolar`);
        return json({ token: accToken(r.a) });
      }
      if (route === 'POST signin') {
        const b = await body(), tel = phoneOf(b.login), raw = loginOf(b.login), login = tel && (!raw || !(await store.getJSON('us/' + raw))) ? tel : raw, T = login && accTries.get(login);
        if (T && T.n >= 10 && now - T.t < 300000) return json({ error: 'many' }, 429);
        const a = login ? await store.getJSON('us/' + login) : null, hash = await passHash(String(b.password || '').slice(0, 100), a?.salt || 'x');
        if (!a || !safeEq(hash, a.hash)) {
          if (login) { if (accTries.size > 2000) accTries.clear(); accTries.set(login, { n: T && now - T.t < 300000 ? T.n + 1 : 1, t: now }); }
          await new Promise(q => setTimeout(q, 700)); return json({ error: 'wrong' }, 401);
        }
        accTries.delete(login); return json({ token: accToken(a) });
      }
      if (route === 'POST me') {
        const a = await accOf(req);
        if (!a) return isAdmin(req) ? json({ state: 'ok', admin: true }) : json({ error: 'login' }, 401);
        const state = isAdmin(req) ? 'ok' : accState(a, now);
        return json({ login: a.login, name: a.name, state, till: accTill(a), trial: !a.ok && a.tr !== undefined ? (state === 'ok' ? 'on' : 'over') : '', paid: a.paid || 0, rej: !!a.rej, pay: state === 'wait' || state === 'expired' ? await payOf() : null });
      }
      if (route === 'POST receipt') { // to'lov cheki (rasm). Uni faqat admin ko'radi; ruxsat o'zidan-o'zi ochilmaydi
        const me = await accOf(req); if (!me) return json({ error: 'login' }, 401);
        const buf = new Uint8Array(await req.arrayBuffer()), ext = imageExt(buf);
        if (!ext || ext === 'gif') return json({ error: 'type' }, 400);
        if (buf.length > 4 * 1024 * 1024) return json({ error: 'big' }, 413);
        const a = await lock('us/' + me.login, async () => {
          const x = await store.getJSON('us/' + me.login); if (!x || !['wait', 'expired'].includes(accState(x, now))) return null;
          if (x.paid && now - x.paid < 5000) return null;
          const old = x.chek; x.chek = `chek-${rid()}.${ext}`; await store.setBin('img/' + x.chek, buf, MIME[ext]); // "chek-" nomi /uploads/ orqali ochilmaydi
          if (old) await store.delBin('img/' + old).catch(() => {});
          x.paid = now; delete x.rej; await store.setJSON('us/' + me.login, x); return x;
        });
        if (!a) return json({ error: 'late' }, 409);
        await ping('pay/' + a.login, `${a.name} to'lov chekini yubordi. Pul tushganini tekshiring.\nLogin: ${a.login}\nAloqa: ${a.tel}\n\nRuxsat berish: ${url.origin}/admin#azolar`);
        return json({ ok: true, paid: a.paid });
      }
      if (route === 'GET receipt') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const login = loginOf(url.searchParams.get('login')), a = login && await store.getJSON('us/' + login), f = a?.chek && await store.getBin('img/' + a.chek);
        if (!f) return json({ error: 'not_found' }, 404);
        return new Response(f.data, { headers: { 'content-type': MIME[a.chek.split('.').pop()], 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
      }
      if (route === 'GET users') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const all = async pre => Promise.all((await store.list(pre)).map(async k => [k, await store.getJSON(k).catch(() => null)]));
        const [us, ps, ls] = await Promise.all([all('us/'), all('p/'), all('ls/')]), L = us.map(x => x[1]).filter(Boolean), last = new Map(ls), on = new Map();
        for (const [k, p] of ps) if (p?.u && now - p.t < FRESH_MS && !(on.get(p.u)?.t > p.t)) on.set(p.u, { t: p.t, room: k.split('/')[1], pl: placeOf(p.pl) }); // hozir muzeydagilar
        const seen = a => { const o = on.get(a.uid), l = last.get('ls/' + a.login); return o ? { on: { room: o.room, pl: o.pl } } : l ? { seen: l.t, room: l.room } : {}; };
        return json({ list: L.map(a => ({ ...seen(a), login: a.login, name: a.name, tel: a.tel, at: a.at, trial: !a.ok && !a.off && a.tr !== undefined ? (onTrial(a, now) ? 'on' : 'over') : '', till: accTill(a), paid: a.paid || 0, chek: !!a.chek, rej: !!a.rej, off: !!a.off, state: accState(a, now) })).sort((a, b) => b.paid - a.paid || b.at - a.at), pay: await payOf() });
      }
      if (route === 'POST user') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const b = await body(), login = loginOf(b.login);
        if (!login || !['open', 'close', 'reject', 'block', 'unblock', 'pass', 'del'].includes(b.act) || b.act === 'open' && tillOf(b, 0, now) === null) return json({ error: 'act' }, 400);
        return lock('us/' + login, async () => {
          const a = await store.getJSON('us/' + login); if (!a) return json({ error: 'not_found' }, 404);
          let pass;
          if (b.act === 'open') { // muddati tugamagan bo'lsa, yangi vaqt ustiga qo'shiladi
            a.till = tillOf(b, a.ok && a.till, now);
            a.ok = true; delete a.tr; delete a.paid; delete a.rej; delete a.off; delete a.block;
          } else if (b.act === 'close') { a.ok = false; a.till = 0; a.off = true; delete a.paid; }
          else if (b.act === 'reject') { delete a.paid; a.rej = true; } // chek to'g'ri emas: odam qaytadan yuklaydi
          else if (b.act === 'block') a.block = true;
          else if (b.act === 'unblock') delete a.block;
          else if (b.act === 'pass') { pass = rid(4); a.salt = rid(16); a.hash = await passHash(pass, a.salt); accTries.delete(login); }
          if (b.act === 'del') { await store.del('us/' + login); await store.del('ls/' + login); if (a.chek) await store.delBin('img/' + a.chek).catch(() => {}); } else await store.setJSON('us/' + login, a);
          if (['close', 'block', 'del'].includes(b.act)) await kickAcc(a);
          return json({ ok: true, pass, till: a.till });
        });
      }
      if (route === 'POST pay') { // kutish oynasida ko'rinadigan narx va karta
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const b = await body(), pay = { price: clean(b.price, 80), card: clean(b.card, 40), who: clean(b.who, 60), hours: b.hours ?? 0, free: b.free ?? 10 }; // hours — shu narxga necha soat beriladi, 0 — muddatsiz
        if (![0, 5, 10, 15, 30].includes(pay.free)) return json({ error: 'free' }, 400); // bepul sinov, daqiqa
        if (!PLANS.includes(pay.hours)) return json({ error: 'hours' }, 400);
        await store.setJSON('cfg/pay', pay);
        return json({ ok: true });
      }

      if (route === 'POST join') {
        const b = await body(), acc = await accOf(req), deny = accDeny(acc, req);
        if (deny) return deny;
        if (acc) b.uid = acc.uid;
        const room = roomOf(b.room);
        if (!room) return json({ error: 'room' }, 400);
        const gate = await lock('gr/' + room, async () => {
          const g = await gateOf(room);
          // to'lab kirgan odamning guruhi darhol ochiq: har bir do'sti baribir o'z hisobi va to'lovi bilan kiradi. off — admin o'zi yopgan
          if (g && !g.open && !g.off && !g.block && !b.wait && okUid(b.uid) && g.owner === b.uid) { g.open = true; await store.setJSON('gr/' + room, g); }
          if (g || !okUid(b.uid) || b.wait) return g; // b.wait — ochilishini kutayotgan odam o'chirilgan guruhni qayta yaratmasin
          const ng = { open: true, owner: b.uid, name: clean(b.name, 24) || 'Mehmon', at: now };
          await store.setJSON('gr/' + room, ng); return ng;
        });
        if (!gate && b.wait) return json({ error: 'deleted' }, 403);
        const who = clean(b.name, 24) || 'Mehmon';
        if (!mayEnter(gate, b.uid, req)) {
          if (!b.wait && !gate?.block && !banOf(gate, b.uid)) await knock(room, `${who} yopiq guruhga kirmoqchi`, url.origin);
          return shut(gate, b.uid);
        }
        if (acc && !isAdmin(req) && !acc.ok && acc.tr === 0) { // bepul vaqt shu daqiqadan boshlanadi
          const { free } = await payOf();
          const x = await lock('us/' + acc.login, async () => { const a = await store.getJSON('us/' + acc.login); if (a && !a.ok && a.tr === 0) { a.tr = Date.now() + free * 60000; await store.setJSON('us/' + acc.login, a); } return a; });
          if (!x || accState(x) !== 'ok') return json({ error: 'access' }, 403);
          Object.assign(acc, x);
        }
        const id = rid();
        const me = { id, name: clean(b.name, 24) || 'Mehmon', color: okColor(b.color), ch: okChar(b.ch), g: b.g ? 1 : 0, x: coord(b.x, 0), z: coord(b.z, 0), r: 0, w: 0, s: -1, pl: placeOf(b.pl), it: b.it & 63, u: okUid(b.uid) ? b.uid : '', ad: isAdmin(req) ? 1 : 0, look: null, sn: now, t: now };
        await Promise.all([store.setJSON(`p/${room}/${id}`, me), seenAt(acc, room, now)]);
        const [peers, chat, arts, { snow }] = await Promise.all([peersExcept(room, id, now), chatSince(room, 0), loadArts(), fxSince(room, now), okUid(b.uid) ? count(room, d => { const u = pidOf(b.uid).slice(0, 8); if (d.u.includes(u) || d.u.length >= 2000) return false; d.u.push(u); }) : null]);
        const set = setFor(arts, room);
        return json({ id, key: peerKey(room, id), peers, chat, arts: visible(arts.list, room), artsV: arts.v, set, shut: shutNow(set, now), snow, open: !!gate?.open, till: isAdmin(req) ? 0 : accTill(acc), trial: !isAdmin(req) && !!acc && !acc.ok, now });
      }

      if (route === 'POST poll') {
        const b = await body();
        if (!okPeer(b)) return json({ error: 'gone' }, 403);
        const room = roomOf(b.room);
        const [was, gate, arts, acc] = await Promise.all([store.getJSON(`p/${room}/${b.id}`), gateOf(room), loadArts(), accOf(req)]), old = was || {}, deny = accDeny(acc, req);
        if (deny) { if (was) await store.del(`p/${room}/${b.id}`); return deny; }
        if (acc) b.uid = acc.uid;
        if (!mayEnter(gate, b.uid, req)) { if (was) await store.del(`p/${room}/${b.id}`); return gate ? shut(gate, b.uid) : json({ error: 'deleted' }, 403); }
        const me = {
          id: b.id, name: clean(b.name, 24) || old.name || 'Mehmon', color: okColor(b.color || old.color), ch: okChar(b.ch || old.ch), g: b.g ? 1 : 0,
          x: coord(b.x, old.x || 0), z: coord(b.z, old.z || 0),
          r: Number.isFinite(+b.r) ? Math.max(-7, Math.min(7, Math.round(+b.r * 1000) / 1000)) : 0,
          w: b.w ? 1 : 0, s: seatNo(b.s), pl: placeOf(b.pl), it: b.it & 63, em: int(b.em, 8000), sc: int(b.sc, 9999), wr: int(b.wr, 127), od: orderOf(b.od), br: int(b.br, 100), sd: int(b.sd, 3), on: hexId(b.on), kt: placeOf(b.pl) === 'r' ? int(b.kt, 4) : 0, kc: okColor(b.kc || b.color), kp: int(b.kp, 9999), vx: coord(b.vx, 0), vz: coord(b.vz, 0), vc: hexId(b.vc), vm: b.vm ? 1 : 0, u: okUid(b.uid) ? b.uid : '', ad: isAdmin(req) ? 1 : 0, look: typeof b.look === 'string' ? b.look.slice(0, 32) : null, sn: now - (old.sn || 0) > 60000 ? now : old.sn, t: now,
        };
        if (me.sn === now) await seenAt(acc, room, now); // daqiqada bir marta
        const closed = shutNow(setFor(arts, room), now);
        if (isShut(closed, me.pl)) me.pl = 'm'; // bloklangan xonadagi kino, o'yin va boshqalar berilmaydi
        if (me.pl === 'c') await cineSeen(room, b.id, old.pl !== 'c', now);
        const [, peers, chat, { fx, snow }, cine, rd, game] = await Promise.all([store.setJSON(`p/${room}/${b.id}`, me), peersExcept(room, b.id, now), chatSince(room, b.since), fxSince(room, b.fxSince), me.pl === 'c' ? cineOf(room) : null, loadRoom(room), tableOf(me.s) >= 0 ? store.getJSON(`gm/${room}/${tableOf(me.s)}`) : null, was && was.pl !== me.pl && me.pl !== 'm' ? count(room, d => { d.p[me.pl] = (d.p[me.pl] || 0) + 1; }) : null]);
        const hs = await hsPoll(room, b.id, me.u, peers, now);
        const out = { peers, chat, fx, snow, shut: closed, open: !!gate?.open, till: isAdmin(req) ? 0 : accTill(acc), trial: !isAdmin(req) && !!acc && !acc.ok, artsV: arts.v, now };
        if (me.pl === 'c') out.cine = cine;
        if (me.vc) out.vox = await voiceFor(room, b.id, b.vt, now);
        if (b.rv !== rd.v) out.rs = roomView(rd, b.uid);
        if (tableOf(me.s) >= 0) out.game = game;
        if (hs) out.hs = hs;
        if (me.pl === 'r') out.kr = await krPoll(room, b.id, me, peers, now);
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
        const [p, gate] = await Promise.all([store.getJSON(`p/${room}/${b.id}`), gateOf(room)]);
        if (!p) return json({ error: 'gone' }, 403);
        const mute = !p.ad && muteOf(gate, p.u);
        if (mute) return json({ error: 'muted', till: mute.till }, 403);
        if (p.pl === 'g') { // mafiyada: tunda hamma uxlaydi, o'yindan chiqqanlar gapirmaydi
          const g = await store.getJSON('mf/' + room), q = mfOn(g) && g.P.find(x => x.u === p.u);
          if (q && (!q.a || g.ph === 'night')) return json({ error: 'mafiya' }, 409);
        }
        const m = { i: rid(4), id: b.id, name: p.name || 'Mehmon', color: p.color || '#2f9fdc', text, t: now, p: pidOf(p.u) };
        await lock('chat/' + room, async () => {
          const c = (await store.getJSON('chat/' + room)) || [];
          c.push(m); while (c.length > 60) c.shift();
          await store.setJSON('chat/' + room, c);
        });
        return json({ ok: true, t: now, i: m.i });
      }

      // admin sayti uchun: hamma guruhlar, ruxsati, ichidagilar va kinosi
      if (route === 'GET groups') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const [gk, ck, pk, rk, arts, allCine] = await Promise.all([store.list('gr/'), store.list('cine/'), store.list('p/'), store.list('rm/'), loadArts(), cineOf('*')]);
        const gates = new Map(await Promise.all(gk.map(async k => [k.slice(3), await gateOf(k.slice(3))])));
        const live = new Set(pk.map(k => k.split('/')[1])), films = new Set(ck.map(k => k.slice(5)));
        const known = new Set([...films, ...rk.map(k => k.slice(3)), ...Object.keys(arts.sets || {}), ...arts.list.map(a => a.room)].filter(roomOf));
        const wait = r => { const g = gates.get(r); return !!g && !g.open && !!g.owner && !g.off && !g.block; };
        const names = [...new Set([...gates.keys(), ...known, ...live])].filter(roomOf).sort((a, b) => wait(b) - wait(a) || (gates.get(b)?.at || 0) - (gates.get(a)?.at || 0));
        const rows = await Promise.all(names.slice(0, 300).map(async r => {
          const g = gates.get(r), [c, ps] = await Promise.all([films.has(r) ? cineOf(r) : allCine, live.has(r) ? peersExcept(r, '', now) : []]);
          return { room: r, open: !!g?.open, till: g?.till || 0, block: !!g?.block, wait: wait(r), by: g?.name || '', at: g?.at || 0, who: ps.map(p => p.name), vid: c.vid, all: !!c.all };
        }));
        return json({ groups: rows.filter(r => r.who.length || gates.has(r.room) || known.has(r.room)), all: allCine.vid });
      }

      // guruhni ochish (do'stlar kira oladi), yopish, bloklash (hech kim kira olmaydi) va butunlay o'chirish
      if (route === 'POST group') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const b = await body(), room = roomOf(b.room);
        if (!room) return json({ error: 'room' }, 400);
        if (!['open', 'close', 'block', 'unblock', 'del'].includes(b.act)) return json({ error: 'act' }, 400);
        return lock('gr/' + room, async () => {
          const g = (await gateOf(room)) || { owner: '', name: '', at: now };
          if (b.act === 'del') { await dropRoom(room); return json({ ok: true }); }
          if (b.act === 'block' || b.act === 'unblock') g.block = b.act === 'block'; // ochiq-yopiqligi eslab qolinadi
          else { g.open = b.act === 'open'; g.off = !g.open; delete g.till;
            if (g.open) { g.block = false; const t = tillOf({ hours: 0, ...b }, 0, now); if (t === null) return json({ error: 'till' }, 400); if (t) g.till = t; }
          }
          await store.setJSON('gr/' + room, g);
          if (b.act === 'close' || b.act === 'block') for (const k of await store.list(`p/${room}/`)) {
            const p = await store.getJSON(k);
            if (p && !p.ad && (g.block || !g.owner || p.u !== g.owner)) { await store.del(k); await dropVoice(room, p.id); }
          }
          return json({ ok: true });
        });
      }

      // bitta guruhning odamlari: hozir ichidagilar, chiqarilganlar va yozishi taqiqlanganlar
      if (route === 'GET people') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const room = roomOf(url.searchParams.get('room'));
        if (!room) return json({ error: 'room' }, 400);
        const [g, ps] = await Promise.all([gateOf(room), Promise.all((await store.list(`p/${room}/`)).map(k => store.getJSON(k).catch(() => null)))]);
        const list = o => Object.entries(o || {}).filter(([, x]) => live(x)).map(([pid, x]) => ({ pid, name: x.name, till: x.till }));
        return json({ in: ps.filter(p => p && now - p.t < FRESH_MS).map(p => ({ pid: pidOf(p.u), name: p.name, pl: placeOf(p.pl), ad: !!p.ad, first: !!g?.owner && p.u === g.owner })), ban: list(g?.ban), mute: list(g?.mute) });
      }
      // kick — 5 daqiqaga chiqarish, ban — butunlay, mute — yozishni vaqtincha taqiqlash
      if (route === 'POST person') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const b = await body(), room = roomOf(b.room), pid = hexId(b.pid);
        if (!room || !pid) return json({ error: 'person' }, 400);
        if (!['kick', 'ban', 'unban', 'mute', 'unmute'].includes(b.act) || b.act === 'mute' && ![10, 60, 1440].includes(b.min)) return json({ error: 'act' }, 400);
        return lock('gr/' + room, async () => {
          const g = await gateOf(room); if (!g) return json({ error: 'not_found' }, 404);
          const k = b.act.includes('mute') ? 'mute' : 'ban', o = Object.fromEntries(Object.entries(g[k] || {}).filter(([, x]) => live(x)));
          if (b.act.startsWith('un')) delete o[pid];
          else o[pid] = { name: clean(b.name, 24) || 'Mehmon', till: b.act === 'ban' ? 0 : now + (b.act === 'kick' ? KICK_MS : b.min * 60000) };
          if (Object.keys(o).length) g[k] = o; else delete g[k];
          await store.setJSON('gr/' + room, g);
          if (b.act === 'kick' || b.act === 'ban') for (const x of await store.list(`p/${room}/`)) {
            const p = await store.getJSON(x);
            if (p && !p.ad && pidOf(p.u) === pid) { await store.del(x); await dropVoice(room, p.id); }
          }
          return json({ ok: true });
        });
      }

      // suhbatni ko'rish va xabarni o'chirish
      if (route === 'GET chat') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const room = roomOf(url.searchParams.get('room'));
        if (!room) return json({ error: 'room' }, 400);
        return json({ list: ((await store.getJSON('chat/' + room)) || []).map(m => ({ i: m.i || String(m.t), t: m.t, name: m.name, text: m.text, pid: m.p || '' })) });
      }
      if (route === 'POST unchat') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const b = await body(), room = roomOf(b.room);
        if (!room) return json({ error: 'room' }, 400);
        const ok = await lock('chat/' + room, async () => {
          const c = (await store.getJSON('chat/' + room)) || [], rest = c.filter(m => (m.i || String(m.t)) !== b.i);
          if (rest.length === c.length) return false;
          await store.setJSON('chat/' + room, rest); return true;
        });
        if (!ok) return json({ error: 'not_found' }, 404);
        // ekranida turganlarda ham yo'qolsin
        const f = ((await store.getJSON('fx/' + room)) || []).filter(e => now - e.t < 120000 || e.type === 'snow');
        f.push({ id: '', type: 'unchat', i: b.i, t: now }); await store.setJSON('fx/' + room, f);
        return json({ ok: true });
      }

      if (route === 'GET stats') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const q = url.searchParams.get('room'), one = q ? roomOf(q) : null, n = url.searchParams.get('days') === '30' ? 30 : 7;
        if (q && !one) return json({ error: 'room' }, 400);
        const days = Array.from({ length: n }, (_, i) => dayOf(now - (n - 1 - i) * 86400000)), per = days.map(() => new Set()), all = new Set(), places = {}, groups = [];
        await Promise.all((one ? ['st/' + one] : await store.list('st/')).map(async k => {
          const s = await store.getJSON(k), mine = new Set(); if (!s) return;
          let ent = 0;
          days.forEach((d, i) => { const x = s.d[d]; if (!x) return; for (const u of x.u) { per[i].add(u); all.add(u); mine.add(u); } for (const [p, c] of Object.entries(x.p)) { places[p] = (places[p] || 0) + c; ent += c; } });
          if (mine.size || ent) groups.push({ room: k.slice(3), n: mine.size, ent });
        }));
        return json({ days: days.map((d, i) => ({ d, n: per[i].size })), people: all.size, places, groups: groups.sort((a, b) => b.n - a.n || b.ent - a.ent) });
      }

      // Telegram botini ulash. Token faqat serverda turadi, saytga qaytarilmaydi
      if (route === 'GET yt') { if (!isAdmin(req)) return json({ error: 'admin' }, 401); const c = await store.getJSON('cfg/yt'); return json({ on: !!c?.key, web: !!c?.web }); }
      if (route === 'POST yt') { // kalit serverda qoladi. web — hosting Google'ga chiqa olmaydi: admin roziligi bilan kalit o'yinchi brauzeriga beriladi
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const b = await body();
        if (b.act === 'off') { await store.del('cfg/yt'); return json({ ok: true }); }
        const key = String(b.key || '').trim(); if (!/^[\w-]{20,80}$/.test(key)) return json({ error: 'key' }, 400);
        if (b.web === true) { await store.setJSON('cfg/yt', { key, web: true }); return json({ ok: true }); }
        const f = await ytFind(YT_API, key, 'karaoke'); if (f.error && f.error !== 'quota') return json({ error: f.error, why: f.why }, 400);
        await store.setJSON('cfg/yt', { key }); return json({ ok: true });
      }
      if (route === 'POST ytq') { // karaoke oynasidagi qidiruv
        const b = await body();
        if (!(await inRoom(b)) || !okUid(b.uid)) return json({ error: 'gone' }, 403);
        const { key, web } = (await store.getJSON('cfg/yt')) || {}, q = clean(b.q, 80).toLowerCase();
        if (!key || !q) return json({ on: !!key, list: [] });
        const WEEK = 7 * 86400000, fresh = h => h && now - h.t < WEEK; // bir marta qidirilgan narsa bir hafta saqlanadi va Google limitini yemaydi
        if (!fresh(ytSeen.get(q))) { const old = await store.getJSON('cfg/ytc').catch(() => null); if (Array.isArray(old)) for (const [k, h] of old) if (fresh(h) && !ytSeen.has(k)) ytSeen.set(k, h); }
        const hit = ytSeen.get(q); if (fresh(hit)) return json({ on: true, list: hit.list });
        const room = roomOf(b.room), day = Math.floor(now / 86400000), c = ytCnt.get(room), n = c?.day === day ? c : { day, n: 0, t: 0 };
        if (n.n >= 30) return json({ error: 'quota' }, 429); // bitta guruh hammaning limitini tugatmasin
        if (now - n.t < 1500) return json({ error: 'fast' }, 429);
        n.n++; n.t = now; ytCnt.set(room, n);
        if (web) return json({ on: true, web: key }); // brauzer o'zi qidiradi; natijasi hammaga tarqatilmaydi (soxtasini yuborish mumkin)
        const f = await ytFind(YT_API, key, q); if (f.error) return json({ error: f.error === 'quota' ? 'quota' : 'yt' }, 502);
        ytSeen.delete(q); ytSeen.set(q, { t: now, list: f.list }); for (const [k, h] of ytSeen) if (!fresh(h) || ytSeen.size > 200) ytSeen.delete(k);
        await store.setJSON('cfg/ytc', [...ytSeen]).catch(() => {});
        return json({ on: true, list: f.list });
      }
      if (route === 'GET tg') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const c = await store.getJSON('cfg/tg'); return json({ on: !!c?.chat, bot: c?.bot || '', name: c?.name || '' });
      }
      if (route === 'POST tg') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const b = await body(), old = await store.getJSON('cfg/tg');
        const say = (c, text) => tgCall(c.token, 'sendMessage', { chat_id: c.chat, text });
        if (b.act === 'off') { await store.del('cfg/tg'); return json({ ok: true }); }
        if (b.act === 'test') { const r = old?.chat ? await say(old, 'Sinov xabari: WonderLand bilan aloqa bor ✅') : {}; return r.ok ? json({ ok: true }) : json({ error: 'send', why: r.why }, 502); }
        const token = String(b.token || '').trim();
        if (!/^\d{5,15}:[\w-]{30,60}$/.test(token)) return json({ error: 'token' }, 400);
        const hello = 'WonderLand ulandi ✅ Guruhga ruxsat so\'ralganda shu yerga xabar keladi.';
        // eng oson yo'l: token va chat ID. Bitta xabar yuboriladi — yetib borsa, hammasi to'g'ri
        if (b.chat) {
          if (!/^-?\d{4,16}$/.test(b.chat)) return json({ error: 'chat' }, 400);
          const c = { token, chat: +b.chat, bot: '', name: '' }, r = await say(c, hello);
          if (r.ok) { const t = r.result?.chat || {}; c.bot = r.result?.from?.username || ''; c.name = clean(t.title || [t.first_name, t.last_name].filter(Boolean).join(' '), 60); }
          else if (r.error_code) return json({ error: r.error_code === 401 || r.error_code === 404 ? 'token' : 'chat' }, 400);
          await store.setJSON('cfg/tg', c); // aloqa uzilgan bo'lsa ham saqlanadi: keyin "Sinov xabari" bilan tekshiriladi
          return json({ ok: true, sent: !!r.ok, why: r.why, bot: c.bot, name: c.name });
        }
        if (!/^\d{6}$/.test(b.code || '')) return json({ error: 'code' }, 400);
        const bot = await tgCall(token, 'getMe'); if (!bot.ok) return json(bot.error_code ? { error: 'token' } : { error: 'net', why: bot.why }, 400);
        let chat = null, seen = 0;
        // xabar biroz kechikishi mumkin: har safar 3 soniyagacha kutiladi. offset -100 — eng oxirgi xabarlar
        for (let i = 0; !chat && i < 2; i++) {
          const up = await tgCall(token, 'getUpdates', { offset: -100, timeout: 3, allowed_updates: ['message'] }); if (!up.ok) return json(up.error_code === 409 ? { error: 'busy' } : { error: 'net', why: up.why || 'getUpdates ' + up.error_code }, 400);
          seen = up.result.length;
          // chat ID ni kod bo'yicha topamiz: botga boshqa odam yozgan bo'lsa ham adashmaydi ("/start 123456" — havola orqali)
          chat = up.result.map(x => x.message).filter(x => x?.chat?.type === 'private' && String(x.text || '').trim().replace(/^\/start\s+/, '') === b.code).pop()?.chat;
          if (!chat && !i) await new Promise(r => setTimeout(r, 800)); // eski xabarlar bo'lsa, Telegram kutmasdan javob beradi
        }
        if (!chat) return json({ error: 'code', bot: bot.result.username, seen }, 404);
        const c = { token, chat: chat.id, bot: bot.result.username, name: clean([chat.first_name, chat.last_name].filter(Boolean).join(' '), 60) };
        if (!(await say(c, hello)).ok) return json({ error: 'send' }, 502);
        await store.setJSON('cfg/tg', c); return json({ ok: true, bot: c.bot, name: c.name });
      }

      // kinoteatr ekrani: start — video 0-soniyasi to'g'ri keladigan server vaqti, shunda hamma bir joyni ko'radi
      if (route === 'POST cine') {
        const b = await body();
        // kino olib tashlash va boshidan boshlash — faqat admin; pauza va eshik oldida tanlash (pick) — guruhdagi har kim
        const adminAct = ['set', 'stop', 'restart'].includes(b.act);
        if (adminAct ? !isAdmin(req) : !(await inRoom(b))) return json({ error: adminAct ? 'admin' : 'gone' }, adminAct ? 401 : 403);
        const room = adminAct && b.all ? '*' : roomOf(b.room);
        if (!room) return json({ error: 'room' }, 400);
        let c = await cineOf(room);
        const t = Math.max(now, (c.t || 0) + 1);
        if (['look', 'pick', 'end'].includes(b.act)) {
          const inC = (await peersExcept(room, b.id, now)).filter(p => p.pl === 'c');
          const busy = !!c.vid && !c.end && c.pid !== b.id && inC.length > 0; // zaldagilar ko'rayotgan kino almashtirib yuborilmaydi
          if (b.act === 'look') return json({ ok: true, vid: c.vid || null, n: c.n || '', busy, who: inC.map(p => p.name).slice(0, 5) });
          if (b.act === 'end') { // kino tugadi yoki ochilmadi: endi boshqasini tanlasa bo'ladi
            if (c.vid && c.vid === b.vid && !c.end) await store.setJSON('cine/' + room, { ...c, end: true });
            return json({ ok: true });
          }
          if (busy) return json({ error: 'busy' }, 409);
          const y = await ytInfo(b.vid, b.n || 'YouTube video', (await store.getJSON('cfg/yt'))?.web);
          if (y.error) return json({ error: y.error }, y.error === 'vid' ? 400 : 422);
          const at = Date.now(), by = clean(b.name, 24) || 'Mehmon';
          c = { vid: y.id, n: y.name, start: at + CURTAIN, paused: false, pos: 0, by, pid: b.id, pick: true, t: Math.max(at, t) };
          await store.setJSON('cine/' + room, c);
          const { d } = await editRoom(room, d => { d.cinl = [{ y: y.id, n: y.name }, ...(d.cinl || []).filter(x => x.y !== y.id)].slice(0, 10); });
          return json({ ok: true, cine: c, rs: roomView(d, b.uid), now: at });
        }
        if (b.act === 'set') {
          if (!/^[\w-]{11}$/.test(String(b.vid || ''))) return json({ error: 'vid' }, 400);
          c = { vid: b.vid, start: now + CURTAIN, paused: false, pos: 0, by: 'Admin', t };
          if (room === '*') c.all = true;
        } else if (b.act === 'stop') c = { vid: null, t };
        else if (!c.vid) return json({ error: 'empty' }, 409);
        else if (b.act === 'pause') { if (!c.paused) c = { ...c, paused: true, pos: Math.max(0, now - c.start) / 1000, t }; }
        else if (b.act === 'play') { if (c.paused) c = { ...c, end: false, paused: false, start: now - c.pos * 1000, t }; }
        else if (b.act === 'restart') c = { ...c, end: false, paused: false, pos: 0, start: now + CURTAIN, t };
        else return json({ error: 'act' }, 400);
        await store.setJSON('cine/' + room, c);
        return json({ ok: true, cine: c, now });
      }

      // effektlar (masalan, Y tugmasi bilan chiqadigan sharlar) — hamma ko'rishi uchun
      if (route === 'POST fx') {
        const b = await body();
        if (!(await inRoom(b))) return json({ error: 'gone' }, 403);
        const room = roomOf(b.room);
        if (!['balloons', 'pop', 'snow', 'ball', 'photo', 'fire', 'gold', 'feed', 'push', 'sea', 'bday', 'rocket'].includes(b.type)) return json({ error: 'type' }, 400);
        const f = ((await store.getJSON('fx/' + room)) || []).filter(e => now - e.t < 120000 || e.type === 'snow');
        if (f.some(e => e.id === b.id && e.type === b.type && now - e.t < (b.type === 'ball' ? 500 : 1000)) || b.type === 'rocket' && f.some(e => e.type === 'rocket' && now - e.t < 106000)) return json({ error: 'too_fast' }, 429);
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
          const x = clean(b.text, 140), mute = b.act === 'comment' && !isAdmin(req) && muteOf(await gateOf(room), u);
          if (mute) return json({ error: 'muted', till: mute.till }, 403);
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
        } else if (b.act === 'kar') { // karaoke: hammada bir vaqtda boshlanadi; ketayotganini faqat aytayotgan odam to'xtatadi (u karaokedan chiqib ketgan bo'lsa — har kim)
          if (b.song && !Object.hasOwn(KAR, b.song)) return json({ error: 'not_found' }, 404);
          let y = null;
          if (b.yt) { y = await ytInfo(b.yt, b.n, (await store.getJSON('cfg/yt'))?.web); if (y.error) return json({ error: y.error }, y.error === 'vid' ? 400 : 422); }
          const inQ = new Set((await peersExcept(room, b.id, now)).filter(p => p.pl === 'q').map(p => p.id)), t = Date.now();
          fn = d => {
            const k = d.kar;
            if (k && k.id !== b.id && inQ.has(k.id) && t < k.t + (k.y ? KARYT : KAR[k.s] * 1000)) return 'busy';
            d.kar = y ? { y: y.id, n: y.name, by: n, id: b.id, t: t + 5000 } : b.song ? { s: b.song, by: n, id: b.id, t: t + 3500 } : null;
            if (y) d.karl = [{ y: y.id, n: y.name }, ...(d.karl || []).filter(x => x.y !== y.id)].slice(0, 10); // guruhda aytilgan qo'shiqlar
          };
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

      if (route === 'POST hide') {
        const b = await body();
        if (!(await inRoom(b)) || !okUid(b.uid)) return json({ error: 'gone' }, 403);
        const room = roomOf(b.room), mine = await store.getJSON(`p/${room}/${b.id}`);
        if (!mine) return json({ error: 'gone' }, 403);
        const peers = await peersExcept(room, b.id, now), live = new Set([b.id, ...peers.map(p => p.id)]);
        const r = await editHs(room, g => {
          if (g) hsTick(g, now, live);
          const i = g && g.ph !== 'end' ? g.P.findIndex(p => p.u === b.uid && !p.out) : -1, me = g?.P[i];
          if (b.act === 'join') {
            if (hsOn(g)) return { err: 'busy' };
            if (me) return { g };
            const ng = g?.ph === 'wait' ? g : { id: rid(4), P: [], last: g?.P.find(p => p.sk === 1)?.u || '', win: '' };
            if (ng !== g) hsPhase(ng, 'wait', now);
            if (ng.P.length >= HS.max) return { err: 'full' };
            ng.P.push({ u: b.uid, id: b.id, n: mine.name }); return { g: ng };
          }
          if (!me) return { err: 'out' };
          if (b.act === 'leave') { if (g.ph === 'wait') { g.P.splice(i, 1); if (!g.P.length) hsPhase(g, 'end', now); } else { me.out = 1; hsWin(g, now); } return { g }; }
          if (b.act === 'start') {
            if (g.ph !== 'wait') return { err: 'busy' };
            if (g.P.length < 2) return { err: 'few' };
            const L = g.P.length > 2 ? g.P.filter(p => p.u !== g.last) : [...g.P], n = g.P.length >= 7 ? 2 : 1; // bir odam ketma-ket qidiruvchi bo'lmasin
            for (let k = 0; k < n; k++) L.splice(crypto.randomInt(L.length), 1)[0].sk = 1;
            hsPhase(g, 'hide', now); return { g };
          }
          if (!hsOn(g)) return { err: 'late' };
          if (b.act === 'mask') { if (me.sk || me.f || !Number.isInteger(b.d) || b.d < 0 || b.d > HS.looks) return { err: 'late' }; me.d = b.d; return { g }; }
          if (b.act === 'find') { // topilgan odam ham qidiruvchiga aylanadi
            if (g.ph !== 'seek' || !me.sk && !me.f) return { err: 'late' };
            const q = g.P.find(p => p.id === b.t), a = peers.find(p => p.id === b.t);
            if (!q || q.sk || q.f || q.out) return { err: 'late' };
            if (!a || a.pl !== placeOf(b.pl) || Math.hypot(a.x - coord(b.x, 0), a.z - coord(b.z, 0)) > HS.reach) return { err: 'far' };
            q.f = now; q.d = 0; hsWin(g, now); return { g };
          }
          return { err: 'act' };
        });
        return r.err ? json({ error: r.err }, 409) : json({ ok: true, hs: hsView(r.g, b.uid) });
      }

      if (route === 'POST kart') {
        const b = await body();
        if (!(await inRoom(b)) || !okUid(b.uid)) return json({ error: 'gone' }, 403);
        const room = roomOf(b.room), mine = await store.getJSON(`p/${room}/${b.id}`), t = Math.round(+b.t);
        if (!mine) return json({ error: 'gone' }, 403);
        if (b.act === 'lap') { // eng tez aylanish: har kimdan bittadan, eng yaxshi 5 ta
          if (mine.pl !== 'r' || !(t >= 14000 && t <= 600000)) return json({ error: 'time' }, 400);
          const u = pidOf(b.uid).slice(0, 8); let best = false;
          const { err, d } = await editRoom(room, d => {
            const L = d.krec || [], o = L.find(x => x.u === u); if (o && o.t <= t) return 'low';
            d.krec = [...L.filter(x => x.u !== u), { u, n: mine.name, t }].sort((a, c) => a.t - c.t).slice(0, 5); best = d.krec[0].u === u;
          });
          return err ? json({ error: err }, 409) : json({ ok: true, best, rs: roomView(d, b.uid) });
        }
        const peers = await peersExcept(room, b.id, now), live = drivers(b.id, mine, peers);
        const r = await editKr(room, g => {
          krTick(g, now, live);
          const p = g?.P.find(x => x.id === b.id);
          if (b.act === 'start') {
            if (g?.ph === 'run') return { err: 'busy' };
            const L = [{ id: b.id, n: mine.name, c: mine.kc || mine.color }, ...peers.filter(q => q.pl === 'r' && q.kt).map(q => ({ id: q.id, n: q.name, c: q.kc }))].slice(0, KR.max);
            for (let i = L.length - 1; i > 0; i--) { const k = crypto.randomInt(i + 1); [L[i], L[k]] = [L[k], L[i]]; } // startdagi o'rin qur'a bilan
            return { g: { id: rid(4), ph: 'run', at: now + KR.lead, P: L } };
          }
          if (!p || g.ph !== 'run' || p.t || p.out) return { err: 'late' };
          if (b.act === 'leave') { p.out = 1; krTick(g, now, live); return { g }; }
          if (b.act === 'done') { const real = now - g.at; if (real < 42000) return { err: 'time' }; p.t = Number.isFinite(t) && Math.abs(t - real) < 5000 ? t : real; krTick(g, now, live); return { g }; }
          return { err: 'act' };
        });
        return r.err ? json({ error: r.err }, 409) : json({ ok: true, kr: krView(r.g), now });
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
        const set = setFor(arts, key);
        return json({ arts: visible(arts.list, key).map(({ source, ...a }) => a), set, shut: shutNow(set, now) });
      }

      if (route === 'POST settings') {
        if (!isAdmin(req)) return json({ error: 'admin' }, 401);
        const b = await body(), key = b.all ? '*' : roomOf(b.room);
        if (!key) return json({ error: 'room' }, 400);
        if (b.statue !== undefined && !STATUES.includes(b.statue)) return json({ error: 'statue' }, 400);
        if (b.sea !== undefined && !SEASONS.includes(b.sea)) return json({ error: 'sea' }, 400);
        if (b.ny !== undefined && !(b.ny && ['auto', 'on', 'off'].includes(b.ny.m) && Number.isInteger(b.ny.p) && b.ny.p >= 0 && b.ny.p < 16)) return json({ error: 'ny' }, 400);
        if (b.shut !== undefined && !(Array.isArray(b.shut) && b.shut.every(x => DOORS.includes(x)))) return json({ error: 'shut' }, 400);
        const hours = b.hours && typeof b.hours === 'object' ? Object.entries(b.hours) : [];
        if (b.hours !== undefined && (!b.hours || hours.some(([k, h]) => !DOORS.includes(k) || !Array.isArray(h) || h.length !== 2 || !h.every(x => HHMM.test(x)) || h[0] === h[1]))) return json({ error: 'hours' }, 400);
        if (b.bday && !(clean(b.bday.n, 24) && Number.isInteger(b.bday.a) && b.bday.a >= 1 && b.bday.a <= 120 && [3, 24, 72].includes(b.bday.h))) return json({ error: 'bday' }, 400);
        const arts = await loadArts(), sets = (arts.sets ||= {});
        const s = (sets[key] ||= {});
        let old = null;
        if (b.statue) { if (key === '*') for (const x of Object.values(sets)) delete x.statue; s.statue = b.statue; }
        if (b.ny) { if (key === '*') for (const x of Object.values(sets)) delete x.ny; s.ny = { m: b.ny.m, p: b.ny.p }; }
        if (b.sea) { if (key === '*') for (const x of Object.values(sets)) delete x.sea; s.sea = b.sea; }
        if (b.shut) { if (key === '*') for (const x of Object.values(sets)) delete x.shut; s.shut = DOORS.filter(x => b.shut.includes(x)); }
        if (b.hours) { if (key === '*') for (const x of Object.values(sets)) delete x.hours; s.hours = Object.fromEntries(hours); }
        if (b.bday !== undefined) { if (key === '*') for (const x of Object.values(sets)) delete x.bday; if (b.bday) s.bday = { n: clean(b.bday.n, 24), a: b.bday.a, at: now, till: now + b.bday.h * 3600000 }; else delete s.bday; }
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
