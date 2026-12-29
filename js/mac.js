// つないだ、ご自分の Mac との話（experiment/door.mjs が相手）。つなぐ前は、どこにも送らない。
//   ・住所は、使う人が最初に1回入れる（このファイルには書かない）。Tailscale の住所（….ts.net）だけを受け付ける
//   ・何月かを聞く（写真1枚を縮めて送る。Mac は、字を読んで月だけを返し、写真を残さない）
//   ・束を送る。Mac が「全部そろって届いた」と返し、控えの印（SHA-256）が合ったときだけ、届いたとみなす
import * as store from './store.js';

const LONG_SIDE = 1600, JPEG_Q = 0.75, DATE_WAIT_MS = 6000;

/** 入れてもらった住所を、そろえる。使えない住所なら null */
export function cleanAddress(raw) {
  let u;
  const s = String(raw || '').trim();
  try { u = new URL(/^https?:\/\//.test(s) ? s : `https://${s}`); } catch (e) { return null; }
  if (u.username || u.password) return null;
  const mine = u.protocol === 'https:' && /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(u.hostname);
  // 手元のテストのときだけ、この機械の中の住所も使える
  const test = u.hostname === '127.0.0.1' && window.location.hostname === '127.0.0.1';
  return mine || test ? u.origin : null;
}

export const getAddress = async () => cleanAddress(await store.getMeta('mac'));
export const setAddress = (address) => store.setMeta('mac', address);

async function ask(address, path, { method = 'GET', body = null, wait = 5000 } = {}) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), wait);
  try {
    const res = await fetch(address + path, { method, body, signal: stop.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', headers: body ? { 'Content-Type': 'application/octet-stream' } : {} });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '断られました');
    return data;
  } finally { clearTimeout(timer); }
}

/** いま、Mac とつながっているか */
export async function hello(address, wait = 5000) {
  if (!address) return false;
  try { return (await ask(address, '/hello', { wait })).app === 'receipt-door'; } catch (e) { return false; }
}

/** Mac の中の管理画面（台帳）の住所と、目で見てほしい件の数を聞く。別の機械の住所が返ってきたら使わない */
export async function ledgerOf(address, wait = 8000) {
  try {
    const d = await ask(address, '/hello', { wait });
    if (d.app !== 'receipt-door') return { on: false };
    const u = d.ledger ? cleanAddress(d.ledger) : null;
    return { on: true, address: u && new URL(u).hostname === new URL(address).hostname ? u : null, check: Number.isInteger(d.check) ? d.check : null };
  } catch (e) { return { on: false }; }
}

/** スマホで消した件を、Mac の台帳からも外してもらう（写真は Mac に残り、台帳の画面で戻せる） */
export const dropReceipt = (address, id) => ask(address, `/drop?id=${id}`, { method: 'POST' });

async function shrink(bytes) {
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  const k = Math.min(1, LONG_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  try { return await new Promise((ok, ng) => c.toBlob((b) => (b ? ok(b) : ng(new Error('絵を作れません'))), 'image/jpeg', JPEG_Q)); } finally { c.width = 1; c.height = 1; }
}

/**
 * 1件分の「何月か」を聞く係。撮れた写真を、撮れたそばから add で渡し、件が終わったら result で答えを受け取る。
 * 撮っている間に読み終わるので、終わった瞬間に出せる。
 */
export function createMonthReader(address) {
  const key = [...crypto.getRandomValues(new Uint8Array(10))].map((b) => b.toString(16).padStart(2, '0')).join('');
  let chain = Promise.resolve(), last = null, answered = 0, failed = 0;
  return {
    /** @param {Promise<Uint8Array>|Uint8Array} jpeg 元のコマ */
    add(jpeg) {
      chain = chain.then(async () => {
        try { last = await ask(address, `/date?key=${key}`, { method: 'POST', body: await shrink(await jpeg), wait: DATE_WAIT_MS }); answered += 1; } catch (e) { failed += 1; }
      });
    },
    /** @returns {Promise<{ month: number|null, year?: number, thisYear?: boolean, entity?: string|null, offline?: boolean }>} */
    async result() { await chain; return last || { month: null, offline: failed > 0 && !answered }; },
  };
}

/** 画面に出す言葉と、読み上げる言葉 */
export function monthWords(m) {
  if (!m || !m.month) return { big: '？月', small: m && m.offline ? 'Mac につながりません' : '日付が写っていません（撮り直すと安心）', say: m && m.offline ? '' : '日付が、わかりません' };
  const who = m.entity === 'company' ? '会社' : m.entity === 'personal' ? '個人' : '';
  return { big: `${m.month}月`, small: [m.thisYear === false ? `${m.year}年` : '', who].filter(Boolean).join('・'), say: `${m.thisYear === false ? `${m.year}年、` : ''}${m.month}月${who ? `、${who}` : ''}` };
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * 束を送る。Mac が受け取って、中身がそろっているのを確かめた返事が来たときだけ、正常に終わる。
 * @param {File} file
 * @param {(share: number) => void} onProgress 0〜1
 * @param {AbortSignal|null} signal やめるとき
 * @returns {Promise<{ receipts: number, photos: number }>} つながらない・途中で切れたときの失敗には、again: true を付ける（やり直せば届くかもしれない）
 */
export async function sendBundle(address, file, onProgress = () => {}, signal = null) {
  const sha = hex(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  const data = await new Promise((resolve, reject) => {
    // 進みぐあいを出すため、fetch ではなく XMLHttpRequest を使う
    const x = new XMLHttpRequest();
    const lost = (text) => reject(Object.assign(new Error(text), { again: true }));
    // 進まなくなったら、切ってやり直す。ほかのアプリから戻った直後は、止まっていた時間を数えない
    let last = Date.now(), tick = last, all = false;
    const guard = setInterval(() => { const now = Date.now(); if (now - tick > 8000) last = now; tick = now; if (now - last > (all ? 120000 : 20000)) x.abort(); }, 2000);
    const stop = () => x.abort();
    if (signal) { if (signal.aborted) { clearInterval(guard); lost('やめました'); return; } signal.addEventListener('abort', stop); }
    x.open('POST', `${address}/bundle?name=${encodeURIComponent(file.name)}&size=${file.size}&sha256=${sha}`);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = (e) => { last = Date.now(); if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.upload.onload = () => { last = Date.now(); all = true; onProgress(1); };
    x.onload = () => { let d = null; try { d = JSON.parse(x.responseText); } catch (e) { /* 下で断る */ } if (x.status === 200 && d && d.ok) resolve(d); else reject(new Error((d && d.error) || 'Mac が受け取れませんでした')); };
    x.onerror = () => lost('Mac につながりません');
    x.onabort = () => lost('途中で切れました');
    x.onloadend = () => { clearInterval(guard); if (signal) signal.removeEventListener('abort', stop); };
    x.send(file);
  });
  if (data.sha256 !== sha) throw new Error('届いた中身が、合いません');
  return data;
}
