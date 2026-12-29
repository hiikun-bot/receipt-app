// 影とむら取り・薄い字を控えめに濃くする。入力は、まっすぐに直したレシート（グレー）。画面なしで動く。
//
// やり方:
//   1) 画像を小さなます目に分け、ます目ごとに「紙の明るさ」（明るいほうから15%の位置の値）を取る。
//   2) 黒い帯や太い字で「まわりよりずっと暗い」ます目だけを、まわりの紙の明るさで埋める。
//      影（折り目の片側、手やスマホの影）は、まわりより少し暗いだけなので、そのまま残す → 3) でそこだけ明るくなる。
//   3) 元の画像を、その場所の紙の明るさで割る。紙はどこでも同じ白さになる。
//   4) いちばん濃い字が薄ければ、全体の字を少し濃くする（倍率に上限）。
// できないこと: こすれて消えた字・色あせて消えた字は戻らない。

export const CLEAN_DEFAULTS = {
  BLOCK_FRAC: 1 / 48, // ます目の大きさ（幅に対して）
  CLOSE: 2,           // 黒い帯や太い字を紙で埋める広さ（ます目の数）
  FILL_BELOW: 0.6,    // まわりの明るさの、この割合より暗います目だけを埋める（それより浅い暗さは、影とみる）
  TARGET: 245,        // 紙をこの明るさにそろえる
  INK_TARGET: 45,     // いちばん濃い字を、この明るさに近づける
  BOOST_MAX: 1.6,     // 字を濃くする倍率の上限（やりすぎると、紙のざらつきまで濃くなる）
};

function histPercentile(hist, total, q) {
  const need = total * q;
  let acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= need) return v; }
  return 255;
}

/** ます目の上で、広げる（isMax）／縮める。たて・よこに分けて計算 */
function morph(src, gw, gh, r, isMax) {
  const pick = isMax ? Math.max : Math.min;
  const tmp = new Float32Array(gw * gh), out = new Float32Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let v = src[y * gw + x];
    for (let k = -r; k <= r; k++) { const xx = x + k; if (xx >= 0 && xx < gw) v = pick(v, src[y * gw + xx]); }
    tmp[y * gw + x] = v;
  }
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let v = tmp[y * gw + x];
    for (let k = -r; k <= r; k++) { const yy = y + k; if (yy >= 0 && yy < gh) v = pick(v, tmp[yy * gw + x]); }
    out[y * gw + x] = v;
  }
  return out;
}

/** 場所ごとの紙の明るさ（ます目） */
export function estimatePaper(g, w, h, opts = {}) {
  const o = { ...CLEAN_DEFAULTS, ...opts };
  const B = Math.max(4, Math.round(w * o.BLOCK_FRAC));
  const gw = Math.ceil(w / B), gh = Math.ceil(h / B);
  let grid = new Float32Array(gw * gh);
  const hist = new Uint32Array(256);
  for (let by = 0; by < gh; by++) for (let bx = 0; bx < gw; bx++) {
    hist.fill(0);
    let n = 0;
    const y1 = Math.min(h, (by + 1) * B), x1 = Math.min(w, (bx + 1) * B);
    for (let y = by * B; y < y1; y++) for (let x = bx * B; x < x1; x++) { hist[g[y * w + x]] += 1; n += 1; }
    grid[by * gw + bx] = histPercentile(hist, n, 0.85);
  }
  // まわりの紙の明るさ（広げてから縮める）。まわりよりずっと暗います目（黒い帯・太い字）だけ、それで埋める
  const around = morph(morph(grid, gw, gh, o.CLOSE, true), gw, gh, o.CLOSE, false);
  for (let i = 0; i < grid.length; i++) if (grid[i] < around[i] * o.FILL_BELOW) grid[i] = around[i];
  return { grid, gw, gh, B };
}

/**
 * 影とむらを取って、紙を同じ白さにそろえる（字の濃さは変えない）。
 * @returns {{ g: Uint8Array, w: number, h: number, paper: number }}  paper は、元の画像の紙の明るさ（まんなかの値）
 */
export function flattenPaper(g, w, h, opts = {}) {
  const o = { ...CLEAN_DEFAULTS, ...opts };
  const { grid, gw, gh, B } = estimatePaper(g, w, h, o);
  const out = new Uint8Array(w * h);
  // 速くするための工夫（結果は、1画素ずつ計算する素直なやり方と、まったく同じになる）
  //   ・横の位置で決まる数（どのます目の間か・混ぜる割合）は、列ごとに1回だけ計算しておく。
  //   ・ます目の1行を、横に混ぜた線（幅 w）にしておく。画素ごとには、上下2本の線を、縦の割合で混ぜるだけ。
  const X0 = new Int32Array(w), X1 = new Int32Array(w), FX = new Float64Array(w), OX = new Float64Array(w);
  for (let x = 0; x < w; x++) {
    const gx = Math.min(gw - 1, Math.max(0, (x + 0.5) / B - 0.5));
    const x0 = Math.floor(gx);
    X0[x] = x0; X1[x] = Math.min(gw - 1, x0 + 1); FX[x] = gx - x0; OX[x] = 1 - (gx - x0);
  }
  const lineOf = (r, line) => { // ます目の r 行目を、横に混ぜた線
    const base = r * gw;
    for (let x = 0; x < w; x++) line[x] = grid[base + X0[x]] * OX[x] + grid[base + X1[x]] * FX[x];
    return line;
  };
  let La = new Float64Array(w), Lb = new Float64Array(w), ra = -1, rb = -1;
  const T = o.TARGET;
  for (let y = 0; y < h; y++) {
    const gy = Math.min(gh - 1, Math.max(0, (y + 0.5) / B - 0.5));
    const y0 = Math.floor(gy), y1 = Math.min(gh - 1, y0 + 1), fy = gy - y0, oy = 1 - fy;
    if (ra !== y0) {
      if (rb === y0) { const t = La; La = Lb; Lb = t; ra = rb; rb = -1; } // 1つ下へ進んだ: 下の線を、上の線として使い回す
      else { lineOf(y0, La); ra = y0; }
    }
    if (rb !== y1) {
      if (y1 === y0) { Lb.set(La); } else lineOf(y1, Lb);
      rb = y1;
    }
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const bg = La[x] * oy + Lb[x] * fy;
      const v = (g[row + x] * T) / (bg > 16 ? bg : 16);
      out[row + x] = v > 255 ? 255 : v;
    }
  }
  const sorted = Array.from(grid).sort((a, b) => a - b);
  return { g: out, w, h, paper: sorted[sorted.length >> 1] };
}

/**
 * 薄い字を、控えめに濃くする（紙を白くそろえたあとの画像に使う）。
 * @returns {{ g: Uint8Array, w: number, h: number, inkLevel: number, boost: number }}
 */
export function boostInk(g, w, h, opts = {}) {
  const o = { ...CLEAN_DEFAULTS, ...opts };
  const N = w * h;
  // 明るさごとの数。数える箱を4つに分けて、最後に足す（同じ明るさが続くと、1つの箱では待ちが出て遅くなる。数は同じ）
  const hist = new Uint32Array(256), hb = new Uint32Array(256), hc = new Uint32Array(256), hd = new Uint32Array(256);
  const N4 = N - (N % 4);
  for (let i = 0; i < N4; i += 4) { hist[g[i]] += 1; hb[g[i + 1]] += 1; hc[g[i + 2]] += 1; hd[g[i + 3]] += 1; }
  for (let i = N4; i < N; i++) hist[g[i]] += 1;
  for (let v = 0; v < 256; v++) hist[v] += hb[v] + hc[v] + hd[v];
  const inkLevel = histPercentile(hist, N, 0.01);
  const boost = Math.min(o.BOOST_MAX, Math.max(1, (o.TARGET - o.INK_TARGET) / Math.max(1, o.TARGET - inkLevel)));
  if (boost <= 1.001) return { g, w, h, inkLevel, boost: 1 };
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) lut[v] = v >= o.TARGET ? v : Math.max(0, Math.round(o.TARGET - (o.TARGET - v) * boost));
  const out = new Uint8Array(N);
  for (let i = 0; i < N; i++) out[i] = lut[g[i]];
  return { g: out, w, h, inkLevel, boost };
}

/** 影とむら取り → 薄い字を濃く、を続けて行う */
export function cleanGray(g, w, h, opts = {}) {
  const flat = flattenPaper(g, w, h, opts);
  const b = boostInk(flat.g, w, h, opts);
  return { g: b.g, w, h, flat: flat.g, paper: flat.paper, inkLevel: b.inkLevel, boost: b.boost };
}
