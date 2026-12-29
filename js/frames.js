// カメラの映像からコマを取り出す・絵を JPEG にする・小さな見本の絵を作る。
// ここは画面（Canvas）を使う。計算の部品（receipt/）は、バイトの並びだけを受け取る。

export const FRAME_DEFAULTS = {
  SMALL_LONG: 640,   // かざしている間に使う、小さな写しの長い辺（px）。部品のテストと同じ大きさ
  JPEG_PAPER: 0.9,   // 保存する紙の絵（補正前・補正後）の JPEG の質
  JPEG_FULL: 0.85,   // 元のコマ（試し撮りの記録）の JPEG の質
  JPEG_SMALL: 0.8,   // 小さな写し（試し撮りの記録）の JPEG の質
};

const canvasToBlob = (canvas, type, quality) => new Promise((resolve, reject) => {
  canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('絵を JPEG にできませんでした'))), type, quality);
});

/** Canvas を JPEG のバイトの並びにする */
export async function canvasToJpeg(canvas, quality) {
  const blob = await canvasToBlob(canvas, 'image/jpeg', quality);
  return new Uint8Array(await blob.arrayBuffer());
}

/** グレーの絵を Canvas に描く。maxW を渡すと、その幅まで縮める（見本用。縮めるときは、ますの平均を取る） */
export function grayToCanvas(img, maxW = 0, y0 = 0, y1 = null) {
  const top = Math.max(0, Math.floor(y0));
  const bottom = Math.min(img.h, Math.ceil(y1 == null ? img.h : y1));
  const srcH = Math.max(1, bottom - top);
  const k = maxW && img.w > maxW ? maxW / img.w : 1;
  const w = Math.max(1, Math.round(img.w * k)), h = Math.max(1, Math.round(srcH * k));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  const data = ctx.createImageData(w, h);
  const px = new Uint32Array(data.data.buffer);
  if (k === 1) {
    for (let y = 0; y < h; y++) {
      const row = (top + y) * img.w;
      for (let x = 0; x < w; x++) { const g = img.g[row + x]; px[y * w + x] = 0xFF000000 | (g << 16) | (g << 8) | g; }
    }
  } else {
    const step = 1 / k;
    for (let y = 0; y < h; y++) {
      const ya = top + Math.floor(y * step), yb = Math.min(bottom, Math.max(ya + 1, top + Math.floor((y + 1) * step)));
      for (let x = 0; x < w; x++) {
        const xa = Math.floor(x * step), xb = Math.min(img.w, Math.max(xa + 1, Math.floor((x + 1) * step)));
        let acc = 0, n = 0;
        for (let yy = ya; yy < yb; yy++) { const row = yy * img.w; for (let xx = xa; xx < xb; xx++) { acc += img.g[row + xx]; n += 1; } }
        const g = n ? Math.round(acc / n) : 255;
        px[y * w + x] = 0xFF000000 | (g << 16) | (g << 8) | g;
      }
    }
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

/** グレーの絵を、JPEG のバイトの並びにする */
export async function grayToJpeg(img, quality = FRAME_DEFAULTS.JPEG_PAPER) {
  const canvas = grayToCanvas(img);
  try {
    return await canvasToJpeg(canvas, quality);
  } finally {
    canvas.width = 1; canvas.height = 1; // 大きな絵を、早く手放す
  }
}

/**
 * JPEG の中身が、元のグレーの絵と合っているかを、ざっと確かめる。
 * 処理の係（Worker）が作った JPEG を、最初の1回だけ見るのに使う（Worker で絵を作る道は、端末によって動きが違いうるため）。
 * 縮めずに、横長の帯を3か所だけ切り出して、画素ごとの明るさを比べる。
 * @param {ArrayBuffer|Uint8Array} bytes JPEG
 * @param {{g:Uint8Array|Uint8ClampedArray,w:number,h:number}} img 元の絵
 * @returns {Promise<boolean|null>} true＝合っている／false＝合っていない（開けない・大きさが違う・明るさが違う）／null＝絵が平らすぎて、分からない
 */
export async function jpegMatchesGray(bytes, img, { maxDiff = 14, minSpread = 8, waitMs = 1500 } = {}) {
  if (typeof createImageBitmap !== 'function') return false;
  let bm = null;
  try {
    const open = createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    let timer = null;
    const late = new Promise((r) => { timer = setTimeout(() => r(null), waitMs); });
    bm = await Promise.race([open, late]).finally(() => clearTimeout(timer));
    if (!bm) { open.then((b) => b.close(), () => {}); return false; } // 開くのが、間に合わない
    if (bm.width !== img.w || bm.height !== img.h) return false;
    const bw = Math.min(img.w, 512), bh = Math.min(img.h, 8);
    const x0 = (img.w - bw) >> 1;
    const ys = [0.2, 0.5, 0.8].map((f) => Math.min(img.h - bh, Math.max(0, Math.round(img.h * f))));
    const canvas = document.createElement('canvas');
    canvas.width = bw; canvas.height = bh * ys.length;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ys.forEach((y, i) => ctx.drawImage(bm, x0, y, bw, bh, 0, i * bh, bw, bh));
    const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    canvas.width = 1; canvas.height = 1;
    let diff = 0, sum = 0, sq = 0, n = 0;
    ys.forEach((y, i) => {
      for (let r = 0; r < bh; r++) {
        const src = (y + r) * img.w + x0, dst = (i * bh + r) * bw * 4;
        for (let c = 0; c < bw; c++) {
          const want = img.g[src + c], got = d[dst + c * 4 + 1];
          diff += Math.abs(want - got); sum += want; sq += want * want; n += 1;
        }
      }
    });
    const mean = sum / n, spread = Math.sqrt(Math.max(0, sq / n - mean * mean));
    if (diff / n > maxDiff) return false;
    return spread >= minSpread ? true : null;
  } catch (e) {
    return false;
  } finally {
    if (bm && bm.close) bm.close();
  }
}

/**
 * 「この行から続きを」に出す、紙の はしの数行を切り出す。
 * @param {{g:Uint8Array,w:number,h:number}} img まっすぐに直した紙
 * @param {Array<{y0:number,y1:number}>} lines 行の並び（quality.lines）
 * @param {'tail'|'head'} which tail＝最後の数行、head＝最初の数行
 */
export function edgeLinesCanvas(img, lines, which, { count = 3, maxW = 300 } = {}) {
  if (!img || !lines || !lines.length) return null;
  const pick = which === 'tail' ? lines.slice(-count) : lines.slice(0, count);
  const hgt = pick[pick.length - 1].y1 - pick[0].y0 + 1;
  const pad = Math.max(4, Math.round((hgt / pick.length) * 0.35));
  return grayToCanvas(img, maxW, pick[0].y0 - pad, pick[pick.length - 1].y1 + 1 + pad);
}

/**
 * カメラの映像（<video>）から、コマを取り出す道具。
 * getVideo は、いまの <video> を返す関数（つなぎ直すと、<video> を取り替えることがあるため）。
 */
export function createGrabber(getVideo, opts = {}) {
  const o = { ...FRAME_DEFAULTS, ...opts };
  const fullCanvas = document.createElement('canvas');
  const smallCanvas = document.createElement('canvas');
  // どちらの Canvas も、描いたらすぐ中身を読み出す。読み出しの速い作りを頼む（対応していないブラウザは、無視する）
  const sctx = smallCanvas.getContext('2d', { willReadFrequently: true });
  const fctx = fullCanvas.getContext('2d', { willReadFrequently: true });

  const smallSize = (vw, vh) => {
    const k = Math.min(1, o.SMALL_LONG / Math.max(vw, vh));
    return [Math.max(1, Math.round(vw * k)), Math.max(1, Math.round(vh * k))];
  };
  const fit = (canvas, w, h) => { if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; } };

  return {
    fullCanvas, smallCanvas,
    /** 映像が流れているか */
    ready() { const v = getVideo(); return !!v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0; },
    /** かざしている間の、小さな写し */
    small() {
      const v = getVideo();
      const [sw, sh] = smallSize(v.videoWidth, v.videoHeight);
      fit(smallCanvas, sw, sh);
      sctx.drawImage(v, 0, 0, sw, sh);
      const d = sctx.getImageData(0, 0, sw, sh);
      return { rgba: d.data, w: sw, h: sh };
    },
    /**
     * 撮る瞬間。いまのコマを、保存する大きさの Canvas に写し取る。同じコマから作った小さな写し（紙をさがす用）を返す。
     * 大きなコマの中身は、このあと readFull() で読み出す（紙のまわりだけを読めば、速い）。
     */
    draw() {
      const v = getVideo();
      const vw = v.videoWidth, vh = v.videoHeight;
      fit(fullCanvas, vw, vh);
      fctx.drawImage(v, 0, 0, vw, vh);
      const [sw, sh] = smallSize(vw, vh);
      fit(smallCanvas, sw, sh);
      sctx.drawImage(fullCanvas, 0, 0, sw, sh);
      const sd = sctx.getImageData(0, 0, sw, sh);
      return { rgba: sd.data, w: sw, h: sh };
    },
    /** 直前に draw() で写し取ったコマの大きさ */
    fullSize() { return { w: fullCanvas.width, h: fullCanvas.height }; },
    /**
     * 直前に draw() で写し取ったコマを読み出す。
     * @param {{x:number,y:number,w:number,h:number}|null} region 読み出す範囲（コマの座標）。null なら、コマ全体
     * @returns {{ rgba: Uint8ClampedArray, w: number, h: number, src?: object }} w・h は、コマ全体の大きさ。
     *   範囲を渡したときは、rgba はその範囲だけで、src にその範囲が入る（pipeline.js の processShot に、そのまま渡せる）
     */
    readFull(region = null) {
      const vw = fullCanvas.width, vh = fullCanvas.height;
      if (!region) return { rgba: fctx.getImageData(0, 0, vw, vh).data, w: vw, h: vh };
      const { x, y, w, h } = region;
      return { rgba: fctx.getImageData(x, y, w, h).data, w: vw, h: vh, src: { x, y, w, h } };
    },
    /** 撮る瞬間。保存する大きさのコマ（全体）と、同じコマから作った小さな写し */
    both() {
      const small = this.draw();
      return { full: this.readFull(), small };
    },
    /** 直前に draw() で写し取ったコマを、JPEG にする（試し撮りの記録用） */
    fullJpeg() { return canvasToJpeg(fullCanvas, o.JPEG_FULL); },
    smallJpeg() { return canvasToJpeg(smallCanvas, o.JPEG_SMALL); },
    /** 持っている絵を手放す（画面を離れるとき） */
    release() { fullCanvas.width = 1; fullCanvas.height = 1; smallCanvas.width = 1; smallCanvas.height = 1; },
  };
}
