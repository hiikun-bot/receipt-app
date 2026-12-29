// 束を、1つのファイル（ZIP）にまとめる。Mac へは、使う人が自分で送る（共有の画面から AirDrop など）。
// ここからは、どこにも送らない（つないだ Mac へ直接送るのは mac.js）。
import { APP_NAME, APP_VERSION } from '../config.js';
import { makeZip, zipSize } from './zip.js';
import { stampJst } from './util.js';
import * as store from './store.js';
import { JUDGE_DEFAULTS } from './receipt/quality.js';
import { SESSION_DEFAULTS } from './receipt/session.js';
import { MOTION_DEFAULTS } from './receipt/motion.js';
import { BAND_DEFAULTS } from './receipt/band.js';
import { PIPELINE_DEFAULTS } from './receipt/pipeline.js';
import { FRAME_DEFAULTS } from './frames.js';

const enc = new TextEncoder();
const pad = (n, len) => String(n).padStart(len, '0');

/** 束の中の、写真のファイル名。例: r003-2-clean.jpg（3件目・2枚目・補正後） */
export function photoFileName(seq, index, kind) {
  return `r${pad(seq, 3)}-${index + 1}-${kind}.jpg`;
}

/**
 * 束をまとめる。
 * @param {number} bundleId
 * @param {{ kinds?: string[], onProgress?: (done: number, total: number) => void }} opts kinds は、入れる絵の種類
 * @returns {Promise<{ file: File, name: string, size: number, photos: number, files: number, from: number }>} from は、まとめ始めた時刻（ここまでに撮り終わった件が、必ず入っている）
 */
export async function buildBundleZip(bundleId, { kinds = store.PHOTO_KINDS, onProgress = () => {} } = {}) {
  const from = Date.now();
  const bundle = await store.getBundle(bundleId);
  if (!bundle) throw new Error('束が見つかりません');
  const [receipts, photos, trace, settings] = await Promise.all([store.listReceipts(bundleId), store.listPhotos(bundleId), store.listTrace(bundleId), store.getSettings()]);
  const seqOf = new Map();
  for (const r of receipts) for (const pid of r.photoIds || []) seqOf.set(pid, r.seq);
  const dir = `receipt-bundle-${pad(bundle.no, 4)}`;
  const files = [];
  const total = photos.length + trace.filter((t) => t.hasSmall).length;
  let n = 0;
  const photoRows = [];
  for (const p of photos) {
    const seq = seqOf.get(p.id) ?? 0; // 0＝どの件にも結ばれていない
    const names = {};
    const has = p.kinds || [], lean = has.includes('full'); // 元のコマがあれば、切り出した絵（rect・clean）は送らない。Mac は元のコマで読む（2026-12-29 の束で、送る量の半分がこれだった）
    for (const k of has) {
      if (!kinds.includes(k) || (lean && (k === 'rect' || k === 'clean'))) continue;
      const b = await store.getBlob(store.photoKey(p.id, k));
      if (!b) continue;
      names[k] = photoFileName(seq, p.index ?? 0, k);
      files.push({ name: `${dir}/${names[k]}`, bytes: new Uint8Array(b.bytes), date: new Date(p.at || Date.now()) });
    }
    photoRows.push({ ...p, seq, files: names });
    n += 1; onProgress(n, total);
  }
  const traceRows = [];
  for (const t of trace) {
    let file = null;
    if (t.hasSmall) {
      const b = await store.getBlob(store.traceKey(t.id));
      if (b) {
        file = `x${pad(t.id, 5)}-small.jpg`;
        files.push({ name: `${dir}/${file}`, bytes: new Uint8Array(b.bytes), date: new Date(t.at || Date.now()) });
      }
      n += 1; onProgress(n, total);
    }
    traceRows.push({ ...t, file });
  }
  const info = {
    app: { name: APP_NAME, version: APP_VERSION },
    exportedAt: new Date().toISOString(),
    exportedAtJst: stampJst(),
    device: { userAgent: navigator.userAgent, screen: [window.screen.width, window.screen.height], pixelRatio: window.devicePixelRatio || 1 },
    settings,
    // 合格ラインと合図の数字（どれも仮）。撮ったときの値を、あとで見比べられるように入れておく
    defaults: { JUDGE_DEFAULTS, SESSION_DEFAULTS, MOTION_DEFAULTS, BAND_DEFAULTS, PIPELINE_DEFAULTS, FRAME_DEFAULTS },
    bundle,
    counts: store.countBags(receipts),
    receipts,
    photos: photoRows,
  };
  const now = new Date();
  files.unshift(
    { name: `${dir}/bundle.json`, bytes: enc.encode(JSON.stringify(info, null, 1)), date: now },
    { name: `${dir}/trace.json`, bytes: enc.encode(JSON.stringify(traceRows)), date: now },
  );
  const parts = makeZip(files);
  const name = `${dir}-${stampJst()}.zip`;
  const file = new File(parts, name, { type: 'application/zip' });
  return { file, name, size: zipSize(parts), photos: photos.length, files: files.length, from };
}

/** 共有の画面（AirDrop など）で送れるか */
export function canShareFile(file) {
  try { return !!navigator.canShare && navigator.canShare({ files: [file] }); } catch (e) { return false; }
}

/**
 * 共有の画面を開く。指で押した、その場で呼ぶこと（まとめる処理のあとに間があくと、iPhone は開かせてくれない）。
 * @returns {Promise<'shared'|'cancelled'>}
 */
export async function shareFile(file, title) {
  try {
    await navigator.share({ files: [file], title });
    return 'shared';
  } catch (e) {
    if (e && e.name === 'AbortError') return 'cancelled';
    throw e;
  }
}

/** 共有の画面が使えないときの代わり。ファイルとして保存する（ダウンロード） */
export function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
