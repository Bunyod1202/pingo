// WonderLand — kompyuterda ishlatish uchun server. Ishga tushirish: node server.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import net from 'node:net';
import dns from 'node:dns';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createMuseum, roomOf } from './core/museum.mjs';

// Node har bir manzilga ulanishga juda oz vaqt beradi (250 ms): Telegram uzoqroqda, serverda IPv6 bo'lmasa — ETIMEDOUT chiqardi
dns.setDefaultResultOrder('ipv4first');
net.setDefaultAutoSelectFamilyAttemptTimeout(4000);

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = +process.env.PORT || 3000;
const PUB = path.join(ROOT, 'public');
const DATA = process.env.PM_DATA || path.join(ROOT, 'data');
const UP = path.join(DATA, 'uploads');
const DROP = process.env.PM_DROP || path.join(ROOT, 'rasmlar'); // shu papkaga tashlangan rasmlar muzeyga o'zi chiqadi
const CFG = path.join(DATA, 'config.json');
const ARTS = path.join(DATA, 'arts.json');
const IGN = path.join(DATA, 'ignored.json');
fs.mkdirSync(UP, { recursive: true });
fs.mkdirSync(DROP, { recursive: true });

const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const cfg = readJSON(CFG, {});
if (!cfg.password || !cfg.login) {
  cfg.login ||= 'admin'; cfg.password ||= crypto.randomBytes(4).toString('hex');
  fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2));
}

// --- lokal saqlash: muzey rasmlari diskda, pingvinlar va chat xotirada ---
const mem = new Map();
const oldArts = readJSON(ARTS, null); // eski versiya massiv saqlagan bo'lishi mumkin
if (oldArts) mem.set('arts', Array.isArray(oldArts) ? { v: 1, list: oldArts.map((a, i) => ({ ...a, slot: Number.isInteger(a.slot) ? a.slot : i })) } : oldArts);
// guruhlarning kinolari server qayta ochilganda ham saqlanib qoladi
const CINE = path.join(path.dirname(ARTS), 'cine.json');
for (const [k, v] of Object.entries(readJSON(CINE, {}))) if (k.startsWith('cine/')) mem.set(k, v);
const saveCine = () => fs.writeFileSync(CINE, JSON.stringify(Object.fromEntries([...mem].filter(([k]) => k.startsWith('cine/'))), null, 2));
// guruhlarning yurakcha, izoh, natija, tasdiqlanmagan chizmalari, kirish ruxsati, statistikasi, foydalanuvchi hisoblari va Telegram sozlamasi
const ROOMS = path.join(DATA, 'rooms.json'), isRoom = k => /^(rm|dr|gr|st|us|ls|cfg)\//.test(k);
for (const [k, v] of Object.entries(readJSON(ROOMS, {}))) if (isRoom(k)) mem.set(k, v);
const saveRooms = () => { fs.writeFileSync(ROOMS + '.tmp', JSON.stringify(Object.fromEntries([...mem].filter(([k]) => isRoom(k))))); fs.renameSync(ROOMS + '.tmp', ROOMS); };
const store = {
  async getJSON(k) { return mem.has(k) ? structuredClone(mem.get(k)) : null; },
  async setJSON(k, v) { mem.set(k, structuredClone(v)); if (k === 'arts') fs.writeFileSync(ARTS, JSON.stringify(v, null, 2)); else if (k.startsWith('cine/')) saveCine(); else if (isRoom(k)) saveRooms(); },
  async del(k) { const had = mem.delete(k); if (had && isRoom(k)) saveRooms(); else if (had && k.startsWith('cine/')) saveCine(); },
  async list(prefix) { return [...mem.keys()].filter(k => k.startsWith(prefix)); },
  async getBin(k) {
    const f = path.join(UP, path.basename(k));
    if (!fs.existsSync(f)) return null;
    return { data: fs.readFileSync(f), type: null };
  },
  async setBin(k, bytes) { fs.writeFileSync(path.join(UP, path.basename(k)), bytes); },
  async delBin(k) { fs.rmSync(path.join(UP, path.basename(k)), { force: true }); },
};

let ignored = readJSON(IGN, []);
function lanUrls() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${PORT}`);
  // Wi-Fi manzili birinchi tursin; VPN (masalan, Radmin 26.x) manzili faqat o'sha VPN'dagilarga ochiladi
  const home = u => (/\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u) ? 0 : 1);
  out.sort((a, b) => home(a) - home(b));
  return out;
}
const museum = createMuseum(store, {
  password: () => cfg.password,
  login: () => cfg.login,
  tgApi: process.env.PM_TG_API, // faqat sinov uchun
  ytApi: process.env.PM_YT_API, // faqat sinov uchun
  tgIps: process.env.PM_TG_IPS?.split(','), // Telegram'ning zaxira manzillari (bo'lmasa — tayyor ro'yxat)
  urls: () => lanUrls(),
  onDelete: a => { if (a.source && !ignored.includes(a.source)) { ignored.push(a.source); fs.writeFileSync(IGN, JSON.stringify(ignored, null, 2)); } },
});

// --- "rasmlar" papkasini kuzatish ---
let scanning = false;
async function scanDrop() {
  if (scanning) return; scanning = true;
  try {
    let names;
    // rasmlar/rasm.png — hamma guruhlarga, rasmlar/<guruh ID>/rasm.png — faqat shu guruhga
    const pics = d => fs.readdirSync(d).filter(n => /\.(png|jpe?g|gif|webp)$/i.test(n));
    try {
      names = pics(DROP);
      for (const d of fs.readdirSync(DROP, { withFileTypes: true }))
        if (d.isDirectory() && roomOf(d.name)) names.push(...pics(path.join(DROP, d.name)).map(n => d.name + '/' + n));
    } catch { return; }
    const { list } = await museum.loadArts();
    for (const n of names) {
      let st; try { st = fs.statSync(path.join(DROP, n)); } catch { continue; }
      if (!st.isFile() || st.size > 20 * 1024 * 1024 || Date.now() - st.mtimeMs < 1500) continue;
      const source = `${n}|${st.size}`;
      if (ignored.includes(source) || list.some(a => a.source === source)) continue;
      const old = list.find(a => a.source && a.source.split('|')[0] === n);
      if (old) await museum.removeArt(a => a === old || a.id === old.id);
      const a = await museum.addImage(fs.readFileSync(path.join(DROP, n)), { title: path.basename(n).replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '), source, slot: old ? old.slot : null, room: old ? old.room : n.includes('/') ? roomOf(n.split('/')[0]) : null });
      if (a) console.log(`  + Devorga ilindi: ${n}`);
    }
    const gone = await museum.removeArt(a => a.source && !names.includes(a.source.split('|')[0]));
    for (const a of gone) console.log(`  - Devordan olindi: ${a.source.split('|')[0]}`);
  } finally { scanning = false; }
}
scanDrop();
setInterval(scanDrop, 3000);

// --- HTTP ---
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return fs.createReadStream(path.join(PUB, 'index.html')).pipe(res);
  }
  if (req.method === 'GET' && /^\/admin(\/|\.html)?$/.test(url.pathname)) { // admin sayti
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return fs.createReadStream(path.join(PUB, 'admin.html')).pipe(res);
  }
  if (req.method === 'GET' && url.pathname === '/lang.txt') { // ruscha va inglizcha tarjimalar
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
    return fs.createReadStream(path.join(PUB, 'lang.txt')).pipe(res);
  }
  if (req.method === 'GET' && url.pathname === '/books.json') { // kutubxona kitoblari
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
    return fs.createReadStream(path.join(PUB, 'books.json')).pipe(res);
  }
  if (req.method === 'GET' && /^\/vendor\/[\w./-]+\.js$/.test(url.pathname) && !url.pathname.includes('..')) { // three.js: internetsiz ham ochiladi
    const f = path.join(PUB, url.pathname);
    if (fs.existsSync(f)) { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=86400' }); return fs.createReadStream(f).pipe(res); }
  }
  const pic = req.method === 'GET' && /^\/img\/([\w-]+)\.(webp|png|jpg)$/.exec(url.pathname); // logotip va havola rasmi
  if (pic) {
    const f = path.join(PUB, 'img', `${pic[1]}.${pic[2]}`);
    if (fs.existsSync(f)) { res.writeHead(200, { 'Content-Type': 'image/' + pic[2].replace('jpg', 'jpeg'), 'Cache-Control': 'public, max-age=3600' }); return fs.createReadStream(f).pipe(res); }
  }
  if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/uploads/')) { res.writeHead(404); return res.end('not found'); }
  const chunks = [];
  for await (const c of req) { chunks.push(c); if (chunks.reduce((s, x) => s + x.length, 0) > 8 * 1024 * 1024) { res.writeHead(413); return res.end(); } }
  const request = new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
  const r = await museum.handle(request);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('  WonderLand ishga tushdi!');
  console.log('');
  console.log(`  Siz uchun:            http://localhost:${PORT}`);
  for (const u of lanUrls()) console.log(`  Do'stlaringiz uchun:  ${u}`);
  console.log('');
  console.log(`  Admin sayti:          http://localhost:${PORT}/admin`);
  console.log(`  Login:                ${cfg.login}`);
  console.log(`  Parol:                ${cfg.password}   (login va parolni data/config.json da o'zgartirish mumkin)`);
  console.log('');
  console.log(`  Rasm qo'shishning oson yo'li — rasmlarni shu papkaga tashlang:`);
  console.log(`    ${DROP}`);
  console.log(`  Faqat bitta guruh uchun: shu papka ichida guruh ID si nomli papka oching.`);
  console.log('');
  console.log("  To'xtatish uchun shu oynani yoping yoki Ctrl+C bosing.");
  if (process.platform === 'win32' && !process.env.NO_OPEN) exec(`start "" http://localhost:${PORT}`);
});
server.on('error', e => {
  if (e.code === 'EADDRINUSE') console.error(`\n  ${PORT}-port band. Muzey allaqachon ochiq: http://localhost:${PORT}\n  Yangilangan bo'lsa, avval ESKI qora oynani yoping, keyin shu faylni qayta oching.\n`);
  else console.error(e);
});
