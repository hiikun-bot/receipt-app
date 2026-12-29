// 「止まったか・動いたか」を、映像の中身で見る。文字は読まない。画面なしで動く。
//
// 名刺アプリは、紙の四すみの動きで「止まった」を見ている。
// レシートでは、それだけでは足りない。長いレシートを下へずらしている間は、上と下のはしが画面の外にあり、
// 帯のかど（画面のふちで切れた所）は動かないから。
// そこで、帯の中を「行 × 横 24 ます」の粗い絵（しま模様）にして、前のコマと比べる。
//   ・ほとんど同じ … 止まっている
//   ・少しずらすと合う … ゆっくり動いている（ずれの量が分かる）
//   ・どうずらしても合わない … 大きく動いた（または、別の紙）
// 行ごとの明るさ（横1本）だけで比べると、まちがえる。レシートは行の間隔がそろっているので、
// ちょうど何行ぶんか動いたときに「動いていない」ように見えてしまう。横にも分けて、字の並びの違いを見る。
// 数字（MOTION_DEFAULTS）は、どれも仮。実際の iPhone の映像では、まだ確かめていない。

import { bandQuad } from './band.js';

export const MOTION_DEFAULTS = {
  X_INNER: 0.7,    // 帯の幅の、まんなかの何割を見るか（ふちの影や指を避ける）
  COLS: 24,        // 横を何ますに分けるか
  X_STEP: 2,       // 横は何 px おきに拾うか
  MAX_SHIFT: 0.04, // ずれをさがす範囲（画面の高さに対して）
  MIN_ROWS: 24,    // 比べられる行が、これより少ないと「分からない」
  FLOOR: 10,       // 空白ばかりの所で、ノイズを「動いた」と言わないための下駄（明るさの段差）
  PREFER_ZERO: 0.03, // ずれ 0 と大差ないときは、ずれ 0 を採る
  PREFER_NEAR: 0.01, // 同じくらい合うずらし方が2つあるときは、小さいほうを採る（行のくり返しで、遠いほうを拾わない）
};

/**
 * 帯の「しま模様」を取り出す。画面の行（y）ごとに、帯のまんなかあたりを横 COLS ますに分けて、ますごとの明るさの平均を出す。
 * 帯が傾いていても行がぼやけないように、帯の向きに直角な線に沿って拾う。
 * @param {Uint8ClampedArray|Uint8Array} rgba 小さな写し（長い辺 640px ほど）
 * @param {object} band detectBand の結果（found が true のもの）
 * @returns {{ cells: Float32Array, ok: Uint8Array, cols: number, y0: number, y1: number, w: number, h: number, corners: number[][]|null }|null}
 *   cells は h × cols。ok[y] が 1 の行だけ使える（帯の中）。corners は帯の四すみ（画面の長い辺を 1 とした座標）
 */
export function bandSignature(rgba, w, h, band, opts = {}) {
  if (!band || !band.found) return null;
  const o = { ...MOTION_DEFAULTS, ...opts };
  const { left, right, yTop, yBottom, widthPx } = band;
  const a = (left.a + right.a) / 2, b = (left.b + right.b) / 2;
  const len = Math.sqrt(a * a + 1);
  const nx = 1 / len, ny = -a / len; // 帯の向きに直角（行の向き）
  const half = (widthPx * o.X_INNER) / 2;
  const cols = o.COLS, cw = (2 * half) / cols;
  const cells = new Float32Array(h * cols), ok = new Uint8Array(h);
  for (let y = yTop; y <= yBottom; y++) {
    const cx = a * y + b;
    let good = true;
    for (let c = 0; c < cols; c++) {
      let acc = 0, n = 0;
      for (let t = -half + c * cw; t < -half + (c + 1) * cw; t += o.X_STEP) {
        const x = Math.round(cx + t * nx), yy = Math.round(y + t * ny);
        if (x < 0 || x >= w || yy < 0 || yy >= h) continue;
        const p = (yy * w + x) * 4;
        acc += (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
        n += 1;
      }
      if (!n) { good = false; break; }
      cells[y * cols + c] = acc / n;
    }
    if (good) ok[y] = 1;
  }
  const quad = bandQuad(band);
  const k = Math.max(w, h);
  return { cells, ok, cols, y0: yTop, y1: yBottom, w, h, corners: quad ? quad.map(([x, y]) => [x / k, y / k]) : null };
}

/** しま模様の食い違い（0＝同じ、1＝まったく合わない）。prev の y 行目と、cur の y+s 行目を比べる */
function residAt(prev, cur, s, o) {
  const ya = Math.max(prev.y0, cur.y0 - s), yb = Math.min(prev.y1, cur.y1 - s);
  const cols = prev.cols, A = prev.cells, B = cur.cells;
  let rows = 0, sa = 0, sb = 0;
  for (let y = ya; y <= yb; y++) {
    if (!prev.ok[y] || !cur.ok[y + s]) continue;
    rows += 1;
    const ia = y * cols, ib = (y + s) * cols;
    for (let c = 0; c < cols; c++) { sa += A[ia + c]; sb += B[ib + c]; }
  }
  if (rows < o.MIN_ROWS) return null;
  const n = rows * cols, ma = sa / n, mb = sb / n;
  let diff = 0, amp = 0;
  for (let y = ya; y <= yb; y++) {
    if (!prev.ok[y] || !cur.ok[y + s]) continue;
    const ia = y * cols, ib = (y + s) * cols;
    for (let c = 0; c < cols; c++) {
      const da = A[ia + c] - ma, db = B[ib + c] - mb;
      diff += Math.abs(da - db);
      amp += Math.abs(da) + Math.abs(db);
    }
  }
  return diff / (amp + n * o.FLOOR);
}

/**
 * 2つのしま模様を比べる。
 * @returns {{
 *   known: boolean,   // 比べられたか（帯の重なりが少なすぎると false）
 *   shift: number,    // 中身が、縦に何 px ずれたか（下へ動いたら正）。小さな写しの px
 *   shiftFrac: number,// 上を、画面の高さで割ったもの
 *   resid: number,    // いちばん合うずらし方での、食い違い（0〜1）
 *   resid0: number|null, // ずらさないときの食い違い
 *   corners: number,  // 帯のかどが動いた量（画面の長い辺を 1 として、4つのうち最大）
 * }}
 */
export function compareSignatures(prev, cur, opts = {}) {
  const o = { ...MOTION_DEFAULTS, ...opts };
  let corners = 1;
  if (prev && cur && prev.corners && cur.corners) {
    corners = 0;
    for (let i = 0; i < 4; i++) corners = Math.max(corners, Math.hypot(prev.corners[i][0] - cur.corners[i][0], prev.corners[i][1] - cur.corners[i][1]));
  }
  if (!prev || !cur || prev.h !== cur.h || prev.cols !== cur.cols) return { known: false, shift: 0, shiftFrac: 0, resid: 1, resid0: null, corners };
  const S = Math.max(1, Math.round(o.MAX_SHIFT * cur.h));
  const r0 = residAt(prev, cur, 0, o);
  let best = r0, bestS = 0;
  for (let k = 1; k <= S; k++) {
    for (const s of [k, -k]) {
      const r = residAt(prev, cur, s, o);
      if (r == null) continue;
      // ずれ 0 と大差なければ、ずれ 0 のままにする（空白ばかりの所で、でたらめなずれを拾わない）
      if (best == null || r < best - (bestS === 0 ? o.PREFER_ZERO : o.PREFER_NEAR)) { best = r; bestS = s; }
    }
  }
  if (best == null) return { known: false, shift: 0, shiftFrac: 0, resid: 1, resid0: null, corners };
  return { known: true, shift: bestS, shiftFrac: bestS / cur.h, resid: best, resid0: r0, corners };
}
