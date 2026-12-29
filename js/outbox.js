// 束を Mac へ送る係。画面とは別に動くので、送っている間に、ホームや撮る画面へ移っても続く。
//   ・1つずつ順番に送る。Mac につながらない・途中で切れたときは、間をあけて、自動でやり直す
//   ・ほかのアプリへ移ると、iPhone は、このアプリの通信を止める（こちらでは止められない）。戻ったら、自動で続ける
//   ・「送る」を押した印（macWant）を束に残すので、アプリが閉じられても、次に開いたときに続ける。押していない束は、送らない
import * as store from './store.js';
import { buildBundleZip } from './export.js';
import { getAddress, hello, sendBundle, dropReceipt, createMonthReader } from './mac.js';

const WAITS = [3000, 10000, 30000, 60000]; // やり直すまでの間（最後の数字をくり返す）
const jobs = new Map(); // 束の id → { id, state: 'wait'|'pack'|'send'|'check'|'retry'|'ng'|'ok', share, made, stop, why, got }
const watchers = new Set();
let busy = false, tries = 0, timer = null;

const tell = (job) => { for (const fn of [...watchers]) { try { fn(job); } catch (e) { console.error(e); } } };
const set = (job, patch) => { Object.assign(job, patch); if (jobs.get(job.id) === job) tell(job); };
const waiting = (j) => ['wait', 'retry'].includes(j.state);

/** 送っている束の様子が変わるたびに呼ぶ。戻り値を呼ぶと、やめる */
export function watch(fn) { watchers.add(fn); return () => watchers.delete(fn); }
export const jobOf = (id) => jobs.get(id) || null;
export const isSending = (job) => !!job && !['ok', 'ng'].includes(job.state);

/** 画面に出す言葉 */
export function jobText(job) {
  switch (job.state) {
    case 'wait': return '送る順番を待っています…';
    case 'pack': return '写真をまとめています…';
    case 'send': return `送っています… ${Math.floor(job.share * 100)}%`;
    case 'check': return 'Mac が、中身を確かめています…';
    case 'retry': return 'まだ届いていません。Mac につながったら、自動で続けます';
    case 'ok': return `✓ Mac に届きました（${job.got.receipts}件・写真 ${job.got.photos}枚）`;
    default: return `まだ届いていません。${job.why}。もう一度押すか、下の「ほかの方法で送る」を使ってください`;
  }
}

/** この束を送る。もう送っている最中なら、二重に送らない。やり直しを待っているときは、すぐにやり直す */
export async function send(id, made = null) {
  const old = jobs.get(id);
  if (isSending(old)) { kick(); return; }
  const job = { id, state: 'wait', share: 0, made, stop: null, why: '', got: null };
  jobs.set(id, job);
  tell(job);
  await store.updateBundle(id, { macWant: Date.now() });
  kick();
}

/** 1件を消す。もう送った束なら、Mac の台帳からも外す（つながらなければ、次につながったときに） */
export async function removeReceipt(r) {
  const b = await store.getBundle(r.bundleId), job = jobs.get(r.bundleId);
  await store.deleteReceipt(r.id);
  if (job && waiting(job)) job.made = null; // まだ送っていない分は、消したあとの中身で、まとめ直す
  if (b && (b.macAt || b.macWant)) { await store.setMeta('macDrops', [...((await store.getMeta('macDrops')) || []), `b${b.id}-${r.startedAt}`]); flushDrops(); }
}
/** 撮り終わった件から、写真を1枚だけ消す。何月かは、残りの写真で読み直す（間違えた写真の日付が、残らないように） */
export async function removePhoto(r, photoId) {
  const now = (await store.listReceipts(r.bundleId)).find((x) => x.id === r.id);
  if (!now) return;
  if (now.photoIds.length <= 1) { await removeReceipt(now); return; }
  const next = await store.deletePhotoOf(r.id, photoId), job = jobs.get(r.bundleId);
  if (job && waiting(job)) job.made = null;
  if (!next || !next.month) return;
  await store.updateReceipt(r.id, { month: null, monthYear: null, monthEntity: null });
  const mac = await getAddress();
  if (!mac) return;
  const reader = createMonthReader(mac);
  for (const id of next.photoIds) reader.add(store.getBlob(store.photoKey(id, 'full')).then((b) => b.bytes));
  reader.result().then((m) => (m.month ? store.updateReceipt(r.id, { month: m.month, monthYear: m.year, monthEntity: m.entity || null }) : null)).catch(() => {});
}
let dropping = false;
async function flushDrops() {
  if (dropping) return;
  dropping = true;
  try {
    const mac = await getAddress();
    for (let list; mac && (list = (await store.getMeta('macDrops')) || []).length;) {
      await dropReceipt(mac, list[0]);
      await store.setMeta('macDrops', ((await store.getMeta('macDrops')) || []).filter((x) => x !== list[0]));
    }
  } catch (e) { console.warn(e); /* 次に送ったとき・開いたとき・戻ったときに、もう一度 */ } finally { dropping = false; }
}

/** やめる（束を消すとき） */
export function cancel(id) {
  const job = jobs.get(id);
  jobs.delete(id);
  if (job && job.stop) job.stop.abort();
}

/** 全部やめる（Mac とのつながりを切ったとき） */
export async function cancelAll() {
  for (const id of [...jobs.keys()]) cancel(id);
  for (const b of await store.listBundles()) if (b.macWant) await store.updateBundle(b.id, { macWant: null });
}

/** アプリを開いたとき。前に「送る」を押して、まだ届いていない束の続きを送る */
export async function resume() {
  flushDrops();
  for (const b of (await store.listBundles()).reverse()) if (b.macWant && !jobs.has(b.id)) await send(b.id);
}

/** 待っている束があれば、いま始める */
function kick() { clearTimeout(timer); timer = null; pump(); }

async function pump() {
  if (busy) return;
  const job = [...jobs.values()].find(waiting);
  if (!job) return;
  busy = true;
  let again = false;
  try {
    const mac = await getAddress();
    if (!mac) throw new Error('Mac とつないでいません');
    if (job.state === 'retry' && !(await hello(mac))) again = true;
    else {
      if (!job.made) { set(job, { state: 'pack' }); job.made = await buildBundleZip(job.id); }
      if (jobs.get(job.id) !== job) return; // まとめている間に、消された
      job.stop = new AbortController();
      set(job, { state: 'send', share: 0 });
      const got = await sendBundle(mac, job.made.file, (k) => set(job, k < 1 ? { state: 'send', share: k } : { state: 'check', share: 1 }), job.stop.signal);
      if (got.photos !== job.made.photos) throw new Error('届いた枚数が、合いません');
      if (jobs.get(job.id) !== job) return;
      // macFrom: ここまでに撮り終わった件が届いている。このあとに撮った件は、まだ送っていない（store.listBundles の unsent）
      await store.updateBundle(job.id, { macAt: Date.now(), macFrom: job.made.from, macWant: null });
      tries = 0;
      flushDrops();
      set(job, { state: 'ok', got, made: null, stop: null });
    }
  } catch (e) {
    if (jobs.get(job.id) !== job) return;
    console.warn(e);
    if (e.again) again = true;
    else {
      await store.updateBundle(job.id, { macWant: null }).catch(() => {});
      set(job, { state: 'ng', why: e.message, made: null, stop: null });
    }
  } finally {
    busy = false;
    if (again && jobs.get(job.id) === job) {
      set(job, { state: 'retry', stop: null });
      clearTimeout(timer);
      timer = setTimeout(kick, WAITS[Math.min(tries, WAITS.length - 1)]);
      tries += 1;
    } else if ([...jobs.values()].some(waiting)) setTimeout(pump, 0);
  }
}

// ほかのアプリから戻った・電波が戻ったら、待たずに続ける
const back = () => { if (document.hidden) return; flushDrops(); if ([...jobs.values()].some((j) => j.state === 'retry')) { tries = 0; kick(); } };
document.addEventListener('visibilitychange', back);
window.addEventListener('online', back);
