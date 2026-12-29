// 保存の係。写真と記録を、このスマホの中（IndexedDB）に置く。ここからは、どこにも送らない（送るのは、つないだ Mac へだけ。mac.js）。
//
// 箱（表）
//   meta     … 設定・束の番号の続き
//   bundles  … 束（1回の撮影のまとまり）
//   receipts … 件（レシート1件）。どの写真が入っているか（photoIds）・どの袋か・紙のはしとつなぎ目の記録
//   photos   … 写真1枚ごとの数字（その場の判定・帯）。絵そのものは blobs に置く
//   blobs    … 絵（JPEG のバイトの並び）。鍵は「p写真の番号:種類」（rect＝補正前・clean＝補正後・full＝元のコマ・small＝小さな写し）
//              と「t記録の番号:small」（受け入れなかった1コマの小さな写し）
//   trace    … 試し撮りの記録（受け入れなかった1コマの数字・手のボタン・かざしている間の動き）
//
// 絵は、Blob ではなくバイトの並び（ArrayBuffer）で置く（名刺アプリと同じ。iPhone で確実に読み書きできる形）。

const DB_NAME = 'receipt-app';
const DB_VERSION = 1;
export const PHOTO_KINDS = ['rect', 'clean', 'full', 'small'];

let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      let rq;
      try { rq = indexedDB.open(DB_NAME, DB_VERSION); } catch (e) { reject(e); return; }
      rq.onupgradeneeded = () => {
        const db = rq.result;
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
        if (!db.objectStoreNames.contains('bundles')) db.createObjectStore('bundles', { keyPath: 'id', autoIncrement: true });
        if (!db.objectStoreNames.contains('receipts')) db.createObjectStore('receipts', { keyPath: 'id', autoIncrement: true }).createIndex('bundleId', 'bundleId');
        if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id', autoIncrement: true }).createIndex('bundleId', 'bundleId');
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
        if (!db.objectStoreNames.contains('trace')) db.createObjectStore('trace', { keyPath: 'id', autoIncrement: true }).createIndex('bundleId', 'bundleId');
      };
      rq.onsuccess = () => {
        const db = rq.result;
        db.onversionchange = () => { db.close(); dbPromise = null; };
        resolve(db);
      };
      rq.onerror = () => reject(rq.error || new Error('保存の場所を開けませんでした'));
      rq.onblocked = () => reject(new Error('保存の場所が、ほかの画面で使われています。ほかの画面を閉じてください'));
    }).catch((e) => { dbPromise = null; throw e; });
  }
  return dbPromise;
}

const done = (rq) => new Promise((resolve, reject) => {
  rq.onsuccess = () => resolve(rq.result);
  rq.onerror = () => reject(rq.error);
});

/**
 * ひとまとまりの読み書き（途中で失敗したら、全部なかったことになる）。
 * fn の中では、保存の読み書き（done(…)）のほかを待たないこと（待つと、まとまりが先に閉じてしまう）。
 */
async function tx(names, mode, fn, { strict = false } = {}) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    let t;
    try {
      // strict: 書き終わりを、端末の保存まで待つ（「OK」と出したあとで、写真が消えないように）
      t = strict ? db.transaction(names, mode, { durability: 'strict' }) : db.transaction(names, mode);
    } catch (e) {
      try { t = db.transaction(names, mode); } catch (e2) { reject(e2); return; }
    }
    let out;
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error || new Error('保存に失敗しました'));
    t.onabort = () => reject(t.error || new Error('保存を中止しました'));
    Promise.resolve()
      .then(() => fn((name) => t.objectStore(name)))
      .then((v) => { out = v; })
      .catch((e) => { try { t.abort(); } catch (e2) { /* もう閉じている */ } reject(e); });
  });
}

const bytesOf = (v) => {
  if (!v) return null;
  if (v instanceof ArrayBuffer) return v;
  // 一部だけを指している並びは、その分だけを写す
  return v.byteOffset === 0 && v.byteLength === v.buffer.byteLength ? v.buffer : v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength);
};

// ───────── 設定 ─────────

export const SETTING_DEFAULTS = {
  diag: false,        // 撮る画面に、調べるための字（時間の内わけ・紙の数字）を出す
  sound: true,        // 合図の音
  speak: false,       // 撮り終わったとき、何月かを声で読み上げる（周りに人がいることがあるので、初めは切）
  sweep: true,        // なぞり撮り（手に持ってかざす・動いた分だけ撮る・紙をどけたら1件おわり）。切ると、前の撮り方（紙のはしから、重ねて撮る）
  keepFull: true,     // 元のコマ（切り取る前）も残す（試し撮りの間だけ。容量を使う）
  keepRejected: true, // 受け入れなかった1コマの、小さな写しを残す
  keepLooks: true,    // かざしている間の動きの数字を残す
  keepHover: true,    // なかなか撮れないとき、かざしている間の小さな写しを、ときどき残す（理由を、あとで調べるため）
};

export async function getMeta(key, fallback = null) {
  const v = await tx(['meta'], 'readonly', (s) => done(s('meta').get(key)));
  return v === undefined ? fallback : v;
}

export function setMeta(key, value) {
  return tx(['meta'], 'readwrite', (s) => done(s('meta').put(value, key)));
}

export async function getSettings() {
  return { ...SETTING_DEFAULTS, ...((await getMeta('settings')) || {}) };
}

export async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await setMeta('settings', next);
  return next;
}

// ───────── 束 ─────────

/** 開いている束（まだ「終わる」を押していない束）。無ければ null */
export async function findOpenBundle() {
  const all = await tx(['bundles'], 'readonly', (s) => done(s('bundles').getAll()));
  const open = all.filter((b) => !b.endedAt).sort((a, b) => b.id - a.id);
  return open[0] || null;
}

/** 新しい束を作る。番号は、このスマホの中での通し番号 */
export function createBundle(info = {}) {
  return tx(['meta', 'bundles'], 'readwrite', async (s) => {
    const last = (await done(s('meta').get('lastBundleNo'))) || 0;
    const no = last + 1;
    const bundle = { no, startedAt: Date.now(), endedAt: null, ...info };
    bundle.id = await done(s('bundles').add(bundle));
    await done(s('meta').put(no, 'lastBundleNo'));
    return bundle;
  }, { strict: true });
}

export function getBundle(id) {
  return tx(['bundles'], 'readonly', (s) => done(s('bundles').get(id)));
}

export function updateBundle(id, patch) {
  return tx(['bundles'], 'readwrite', async (s) => {
    const b = await done(s('bundles').get(id));
    if (!b) return null;
    const next = { ...b, ...patch };
    await done(s('bundles').put(next));
    return next;
  });
}

/** Mac に届いたあとに撮った件の数（届いていない束では、全部の件） */
export const countUnsent = (bundle, receipts) => (bundle.macAt ? receipts.filter((r) => Math.max(r.finishedAt, r.changedAt || 0) > (bundle.macFrom || bundle.macAt)).length : receipts.length);

/** 袋ごとの件数 */
export function countBags(receipts) {
  const c = { done: 0, wait: 0, manual: 0, total: receipts.length, photos: 0 };
  for (const r of receipts) { if (c[r.bag] != null) c[r.bag] += 1; c.photos += (r.photoIds || []).length; }
  return c;
}

/** 束の一覧（新しい順）。袋ごとの件数つき */
export async function listBundles() {
  const [bundles, receipts] = await tx(['bundles', 'receipts'], 'readonly', (s) => Promise.all([done(s('bundles').getAll()), done(s('receipts').getAll())]));
  const by = new Map();
  for (const r of receipts) { if (!by.has(r.bundleId)) by.set(r.bundleId, []); by.get(r.bundleId).push(r); }
  return bundles.sort((a, b) => b.id - a.id).map((b) => ({ ...b, counts: countBags(by.get(b.id) || []), unsent: countUnsent(b, by.get(b.id) || []) }));
}

export async function listReceipts(bundleId) {
  const rows = await tx(['receipts'], 'readonly', (s) => done(s('receipts').index('bundleId').getAll(bundleId)));
  return rows.sort((a, b) => a.seq - b.seq);
}

export async function listPhotos(bundleId) {
  const rows = await tx(['photos'], 'readonly', (s) => done(s('photos').index('bundleId').getAll(bundleId)));
  return rows.sort((a, b) => a.id - b.id);
}

export async function listTrace(bundleId) {
  const rows = await tx(['trace'], 'readonly', (s) => done(s('trace').index('bundleId').getAll(bundleId)));
  return rows.sort((a, b) => a.id - b.id);
}

// ───────── 写真・件 ─────────

/**
 * 写真を1枚保存する（数字と絵を、ひとまとまりで）。
 * @param {object} meta 写真に付ける数字（flow.js が作る）
 * @param {{ rect?: Uint8Array, clean?: Uint8Array, full?: Uint8Array, small?: Uint8Array }} files JPEG のバイトの並び
 * @returns {Promise<number>} 写真の番号
 */
export function addPhoto(meta, files) {
  const kinds = PHOTO_KINDS.filter((k) => files[k]);
  const sizes = {};
  for (const k of kinds) sizes[k] = files[k].byteLength;
  return tx(['photos', 'blobs'], 'readwrite', async (s) => {
    const id = await done(s('photos').add({ ...meta, receiptId: null, kinds, sizes }));
    for (const k of kinds) await done(s('blobs').put({ type: 'image/jpeg', bytes: bytesOf(files[k]) }, `p${id}:${k}`));
    return id;
  }, { strict: true });
}

/**
 * 写真を1枚保存して、その写真で終わる1件も、ひとまとまりで書く（1件の最後の1枚を撮ったとき）。
 * addPhoto → closeReceipt と同じ中身になる。端末への書き込みを待つのが1回で済むので、合図までが短くなる。
 * 途中で失敗したら、写真も件も、書かれない。
 * @param {object} rec 件。photoIds には、この件の、先に保存してある写真の番号を入れておく（いま保存する写真の番号は、ここで足す）
 * @returns {Promise<{ photoId: number, receiptId: number }>}
 */
export function addPhotoAndClose(meta, files, rec) {
  const kinds = PHOTO_KINDS.filter((k) => files[k]);
  const sizes = {};
  for (const k of kinds) sizes[k] = files[k].byteLength;
  return tx(['photos', 'blobs', 'receipts'], 'readwrite', async (s) => {
    const photo = { ...meta, receiptId: null, kinds, sizes };
    const photoId = await done(s('photos').add(photo));
    for (const k of kinds) await done(s('blobs').put({ type: 'image/jpeg', bytes: bytesOf(files[k]) }, `p${photoId}:${k}`));
    const { id: _ignore, ...row } = rec;
    const before = rec.photoIds || [];
    const receiptId = await done(s('receipts').add({ ...row, photoIds: [...before, photoId] }));
    for (const pid of before) {
      const p = await done(s('photos').get(pid));
      if (p) await done(s('photos').put({ ...p, receiptId }));
    }
    await done(s('photos').put({ ...photo, id: photoId, receiptId }));
    return { photoId, receiptId };
  }, { strict: true });
}

/** 件に、あとから分かったこと（何月か）を書き足す。もう消した件なら、何もしない */
export function updateReceipt(id, patch) {
  return tx(['receipts'], 'readwrite', async (s) => { const r = await done(s('receipts').get(id)); if (r) await done(s('receipts').put({ ...r, ...patch, id })); });
}

/** 1件を書いて、写真をその件に結ぶ。件の番号を返す */
export function closeReceipt(rec) {
  return tx(['receipts', 'photos'], 'readwrite', async (s) => {
    const { id: _ignore, ...row } = rec;
    const id = await done(s('receipts').add(row));
    for (const pid of rec.photoIds || []) {
      const p = await done(s('photos').get(pid));
      if (p) await done(s('photos').put({ ...p, receiptId: id }));
    }
    return id;
  }, { strict: true });
}

export function deletePhotos(ids) {
  if (!ids || !ids.length) return Promise.resolve();
  return tx(['photos', 'blobs'], 'readwrite', async (s) => {
    for (const id of ids) {
      await done(s('photos').delete(id));
      for (const k of PHOTO_KINDS) await done(s('blobs').delete(`p${id}:${k}`));
    }
  });
}

/** 撮り終わった件から、写真を1枚だけ消す。changedAt は、Mac へ送ったあとに変わったかを見る用 */
export function deletePhotoOf(receiptId, photoId) {
  return tx(['receipts', 'photos', 'blobs'], 'readwrite', async (s) => {
    const r = await done(s('receipts').get(receiptId)), i = r ? (r.photoIds || []).indexOf(photoId) : -1;
    if (i < 0) return null;
    const cut = (a) => (a || []).filter((_, k) => k !== i);
    const next = { ...r, photoIds: cut(r.photoIds), shots: cut(r.shots), changedAt: Date.now() };
    await done(s('receipts').put(next));
    await done(s('photos').delete(photoId));
    for (const k of PHOTO_KINDS) await done(s('blobs').delete(`p${photoId}:${k}`));
    return next;
  });
}

/** 1件を、写真ごと消す */
export function deleteReceipt(id) {
  return tx(['receipts', 'photos', 'blobs'], 'readwrite', async (s) => {
    const r = await done(s('receipts').get(id));
    if (!r) return;
    for (const pid of r.photoIds || []) {
      await done(s('photos').delete(pid));
      for (const k of PHOTO_KINDS) await done(s('blobs').delete(`p${pid}:${k}`));
    }
    await done(s('receipts').delete(id));
  });
}

/** 束を、件・写真・記録ごと消す */
export function deleteBundle(bundleId) {
  return tx(['bundles', 'receipts', 'photos', 'blobs', 'trace'], 'readwrite', async (s) => {
    const photos = await done(s('photos').index('bundleId').getAllKeys(bundleId));
    for (const pid of photos) {
      await done(s('photos').delete(pid));
      for (const k of PHOTO_KINDS) await done(s('blobs').delete(`p${pid}:${k}`));
    }
    for (const rid of await done(s('receipts').index('bundleId').getAllKeys(bundleId))) await done(s('receipts').delete(rid));
    for (const tid of await done(s('trace').index('bundleId').getAllKeys(bundleId))) {
      await done(s('trace').delete(tid));
      await done(s('blobs').delete(`t${tid}:small`));
    }
    await done(s('bundles').delete(bundleId));
  });
}

/** 絵を取り出す。無ければ null */
export async function getBlob(key) {
  const v = await tx(['blobs'], 'readonly', (s) => done(s('blobs').get(key)));
  return v || null;
}

export const photoKey = (photoId, kind) => `p${photoId}:${kind}`;
export const traceKey = (traceId) => `t${traceId}:small`;

/**
 * 件に結ばれていない写真（撮っている途中でアプリが閉じた、など）を、1件にまとめて目視の袋へ入れる。
 * 写真を捨てないための後始末。まとめた枚数を返す。
 */
export function recoverOrphans(bundleId) {
  return tx(['receipts', 'photos'], 'readwrite', async (s) => {
    const photos = (await done(s('photos').index('bundleId').getAll(bundleId))).filter((p) => p.receiptId == null).sort((a, b) => a.id - b.id);
    if (!photos.length) return 0;
    const receipts = await done(s('receipts').index('bundleId').getAll(bundleId));
    const seq = receipts.reduce((m, r) => Math.max(m, r.seq || 0), 0) + 1;
    const now = Date.now();
    const id = await done(s('receipts').add({
      bundleId, seq, bag: 'manual', cover: null, reasons: ['interrupted'], byHand: false, endByHand: false,
      startedAt: photos[0].at || now, finishedAt: now, shots: [], photoIds: photos.map((p) => p.id),
    }));
    for (const p of photos) await done(s('photos').put({ ...p, receiptId: id }));
    return photos.length;
  }, { strict: true });
}

// ───────── 試し撮りの記録 ─────────

/** @param {object} entry { bundleId, at, kind, data }  @param {Uint8Array|null} small 小さな写し（JPEG） */
export function addTrace(entry, small = null) {
  return tx(['trace', 'blobs'], 'readwrite', async (s) => {
    const id = await done(s('trace').add({ ...entry, hasSmall: !!small }));
    if (small) await done(s('blobs').put({ type: 'image/jpeg', bytes: bytesOf(small) }, `t${id}:small`));
    return id;
  });
}

/** 試し撮りの記録を1行消す（小さな写しも）。かざしている間の小さな写しを、新しいものだけ残すのに使う */
export function deleteTrace(traceId) {
  return tx(['trace', 'blobs'], 'readwrite', async (s) => {
    await done(s('trace').delete(traceId));
    await done(s('blobs').delete(traceKey(traceId)));
  });
}

// ───────── 容量 ─────────

/** 使っている大きさと、使える大きさ（分からなければ null） */
export async function usage() {
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const e = await navigator.storage.estimate();
      return { used: e.usage ?? null, quota: e.quota ?? null };
    }
  } catch (e) { /* 分からない */ }
  return { used: null, quota: null };
}

/** 「勝手に消さないで」と頼む（ホーム画面に置いたアプリでは、通ることが多い）。通ったか返す */
export async function askPersist() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (navigator.storage.persisted && (await navigator.storage.persisted())) return true;
      return await navigator.storage.persist();
    }
  } catch (e) { /* 頼めない */ }
  return false;
}
