// まっすぐに直したレシート（グレー）から、行のしま模様（行ごとの黒さ）と、文字の行を取り出す。
// その場の判定（quality.js）と、つなぎ目の判定（joint.js）の両方で使う。画面なしで動く。

export const PROFILE_DEFAULTS = {
  PAPER: 245,        // 補正後の紙の明るさ（clean.js の TARGET と同じ）
  NOISE_FLOOR: 24,   // これより薄い「黒さ」は、紙のざらつきとして数えない
  X_MARGIN: 0.04,    // 左右のふちの近くは見ない
  LINE_MIN_ROWS: 3,  // 文字の行として数える、最小の高さ
  LINE_THR: 0.12,    // 行の値が、濃い行の何割を超えたら「文字の行」とするか
  LINE_FLOOR: 0.8,   // 「文字の行」とする値の下限（黒さのしま模様のとき）
  COUNT_FLOOR: 0.012, // 同じく下限（字のある画素の割合で見るとき）
};

/** 小さい順に並べた写し（数の並び専用の並べ替えを使う。ふつうの配列を並べ替えるより、ずっと速い） */
export function sortedCopy(arr) {
  return Float64Array.from(arr).sort();
}

/** 小さい順に並べてある並びの、q（0〜1）の位置の値 */
export function percentileSorted(a, q) {
  if (!a.length) return 0;
  return a[Math.min(a.length - 1, Math.max(0, Math.round((a.length - 1) * q)))];
}

/** 小さい順に並べたときの q（0〜1）の位置の値 */
export function percentile(arr, q) {
  if (!arr.length) return 0;
  return percentileSorted(sortedCopy(arr), q);
}

/** 行ごとの黒さ（0〜）。紙のざらつきは数えない。3行でならす */
export function darkProfile(g, w, h, opts = {}) {
  const o = { ...PROFILE_DEFAULTS, ...opts };
  const x0 = Math.round(w * o.X_MARGIN), x1 = w - x0;
  const raw = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    const row = y * w;
    for (let x = x0; x < x1; x++) { const d = o.PAPER - g[row + x] - o.NOISE_FLOOR; if (d > 0) acc += d; }
    raw[y] = acc / Math.max(1, x1 - x0);
  }
  const p = new Float32Array(h);
  for (let y = 0; y < h; y++) p[y] = (raw[Math.max(0, y - 1)] + raw[y] + raw[Math.min(h - 1, y + 1)]) / 3;
  return p;
}

/**
 * 行ごとの「字のある画素の割合」（0〜1）。3行でならす。
 * 黒さの合計ではなく数で見るので、色あせた薄い行も、濃い行と同じように見つかる（文字の行をさがす用）。
 */
export function inkCountProfile(g, w, h, opts = {}) {
  const o = { ...PROFILE_DEFAULTS, ...opts };
  const x0 = Math.round(w * o.X_MARGIN), x1 = w - x0;
  const lim = o.PAPER - o.NOISE_FLOOR;
  const raw = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    let c = 0;
    const row = y * w;
    for (let x = x0; x < x1; x++) if (g[row + x] <= lim) c += 1;
    raw[y] = c / Math.max(1, x1 - x0);
  }
  const p = new Float32Array(h);
  for (let y = 0; y < h; y++) p[y] = (raw[Math.max(0, y - 1)] + raw[y] + raw[Math.min(h - 1, y + 1)]) / 3;
  return p;
}

/**
 * しま模様から、文字の行（上と下の位置）を取り出す。
 * @returns {{ lines: Array<{y0:number,y1:number}>, thr: number, peak: number }}  y1 は行の最後の行（含む）
 */
export function findLines(profile, opts = {}) {
  const o = { ...PROFILE_DEFAULTS, ...opts };
  const peak = percentile(profile, 0.95);
  const thr = Math.max(o.LINE_FLOOR, peak * o.LINE_THR);
  const lines = [];
  let start = -1;
  for (let y = 0; y <= profile.length; y++) {
    const on = y < profile.length && profile[y] > thr;
    if (on && start < 0) start = y;
    if (!on && start >= 0) { if (y - start >= o.LINE_MIN_ROWS) lines.push({ y0: start, y1: y - 1 }); start = -1; }
  }
  return { lines, thr, peak };
}

/** 行の高さ（まんなかの値）と、行の送り（行の頭から次の行の頭まで。まんなかの値） */
export function lineStats(lines) {
  if (!lines.length) return { lineH: 0, pitch: 0 };
  const hs = lines.map((l) => l.y1 - l.y0 + 1);
  const ps = [];
  for (let i = 1; i < lines.length; i++) ps.push(lines[i].y0 - lines[i - 1].y0);
  return { lineH: percentile(hs, 0.5), pitch: ps.length ? percentile(ps, 0.5) : 0 };
}
