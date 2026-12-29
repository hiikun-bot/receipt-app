// 撮った1コマの処理を、画面とは別の所（Worker）で行う。処理の間も、カメラの映像が止まらないようにするため。
// 中身は receipt/pipeline.js の processShot（テスト・実験の道具と同じもの）。
//
// 答えは、2回に分けて返す。
//   1回目 … 判定と、紙の絵（processShot の結果）。これが届いたら、画面の側は「どの袋か」を決めはじめられる。
//   2回目 … 保存する紙の絵（補正前・補正後）を JPEG にしたもの。画面の側が袋を決めている間に、ここで作っておく。
//           作れない端末・作るのに失敗したときは、その旨を返す（画面の側が、自分で作る）。
import { processShot } from './receipt/pipeline.js';

const now = () => performance.now();

// この Worker で、JPEG を作れるか（まだ分からない＝null。一度失敗したら、もう試さない）
let canEncode = typeof OffscreenCanvas === 'function' ? null : false;

/** グレーの絵を、JPEG（ArrayBuffer）にする */
async function grayToJpeg(img, quality) {
  const canvas = new OffscreenCanvas(img.w, img.h);
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof canvas.convertToBlob !== 'function') throw new Error('この端末の Worker では、絵を JPEG にできません');
  const data = ctx.createImageData(img.w, img.h);
  const px = new Uint32Array(data.data.buffer);
  const g = img.g;
  for (let i = 0; i < g.length; i++) { const v = g[i]; px[i] = 0xFF000000 | (v << 16) | (v << 8) | v; }
  ctx.putImageData(data, 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  canvas.width = 1; canvas.height = 1; // 大きな絵を、早く手放す
  if (!blob || blob.type !== 'image/jpeg' || !blob.size) throw new Error('JPEG になりませんでした');
  return blob.arrayBuffer();
}

self.onmessage = async (e) => {
  const { id, input, jpeg = null } = e.data || {};
  if (id == null) return;
  let copies = null;
  try {
    const r = processShot(input);
    // 画面の側で使うものだけを返す（flat は、つなぎ目用の写しを作ったあとは使わない）
    const result = { band: r.band, fallback: r.fallback, rect: r.rect, clean: r.clean, boost: r.boost, quality: r.quality, judge: r.judge, forJoint: r.forJoint, ms: r.ms };
    // JPEG は、「もう一度」のコマでは作らない（保存しないので。always のときは作る）。紙の絵は画面の側へ渡してしまうので、作る分は写しを取っておく
    const willEncode = !!jpeg && canEncode !== false && (!!jpeg.always || r.judge.verdict !== 'retry');
    if (willEncode) {
      copies = { rect: { g: r.rect.g.slice(), w: r.rect.w, h: r.rect.h }, clean: null };
      // 字を濃くする必要が無かったときは、補正後の絵は、影を取った絵そのもの
      if (r.clean) copies.clean = { g: r.clean.g.slice(), w: r.clean.w, h: r.clean.h };
    }
    const buffers = new Set([r.rect.g.buffer, r.forJoint.g.buffer]);
    if (r.clean) buffers.add(r.clean.g.buffer);
    self.postMessage({ id, ok: true, result, jpegComing: willEncode }, [...buffers]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String((err && err.message) || err) });
    return;
  }
  if (!copies) return;
  try {
    const t = now();
    const [rect, clean] = await Promise.all([grayToJpeg(copies.rect, jpeg.quality), copies.clean ? grayToJpeg(copies.clean, jpeg.quality) : null]);
    canEncode = true;
    self.postMessage({ id, jpeg: { rect, clean, ms: Math.round(now() - t) } }, clean ? [rect, clean] : [rect]);
  } catch (err) {
    canEncode = false;
    self.postMessage({ id, jpeg: null, error: String((err && err.message) || err) });
  }
};

// 読み込みが終わった合図（これが届かなければ、画面の側は、自分の所で処理する）
self.postMessage({ ready: true });
