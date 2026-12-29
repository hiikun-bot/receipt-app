// その場の判定で使う数字を出す（文字は読まない）。入力は、まっすぐに直したレシート（グレー）。画面なしで動く。
//   raw  … 補正前（明るさ・白飛びを見る）
//   flat … 影とむらを取ったもの（clean.js の flattenPaper。字は濃くしていない。字のふち・大きさ・濃さを見る）
// 合格ラインの数字（JUDGE_DEFAULTS）は、どれも仮。実物の写真で決める（設計メモ 14章）。

import { PROFILE_DEFAULTS, inkCountProfile, findLines, lineStats, percentile, sortedCopy, percentileSorted } from './profile.js';

export const QUALITY_DEFAULTS = {
  ...PROFILE_DEFAULTS,
  EDGE_MIN_AMP: 0.25, // 字のふちとして数える明るさの段差（紙と字の差に対して）
  FAINT_DARK: 60,     // 字の黒さ（紙との差）がこれより小さい所は「薄い」。本物のレシート（感熱紙）の、ふつうに読める字は 70〜110 だった
                      // （実際の iPhone の束。設計メモ 4-15）。前の 90 だと、読める字の半分より多くが「薄い」になる。本物の色あせたレシートが届いたら、見直す
  COLS: 4,            // 場所ごとに見るときの、横の分け方
  CLIP_LEVEL: 250,    // これ以上の明るさは「白く飛んでいる」
  V_PAD: 0.3,         // 縦の向きのふちを拾うとき、行の上下に、字の高さの何割まで広げるか
  V_COLS_PER_LINE_H: 4, // 〃 字の高さ1つ分の横幅に、縦の線を何本引くか
  SLOPE_PCT: 0.75,    // ふちの急さは、急なほうから 1/4 の所の値で比べる
  LINE_REF_MAX: 0.12, // 〃 比べる字の高さの上限（紙の幅に対して）。ふつうの字は、紙の幅の 4〜6%（58mm の紙に 3mm の字）
};

/**
 * 明るさ（0〜255）ごとの、画素の数。
 * 数える箱を4つに分けて、最後に足す（同じ明るさの画素が続くと、1つの箱では待ちが出て遅くなる。数は同じ）。
 */
export function countLevels(g, n) {
  const h0 = new Uint32Array(256), h1 = new Uint32Array(256), h2 = new Uint32Array(256), h3 = new Uint32Array(256);
  const n4 = n - (n % 4);
  for (let i = 0; i < n4; i += 4) { h0[g[i]] += 1; h1[g[i + 1]] += 1; h2[g[i + 2]] += 1; h3[g[i + 3]] += 1; }
  for (let i = n4; i < n; i++) h0[g[i]] += 1;
  for (let v = 0; v < 256; v++) h0[v] += h1[v] + h2[v] + h3[v];
  return h0;
}

/** 1行（横1列）の中の、字のふちのぼけ幅（明るさが 10% から 90% まで変わるのに何 px かかるか）を集める */
function edgeWidthsInRow(g, w, y, x0, x1, minAmp, out, slopes = null) {
  const row = y * w;
  const T = Math.max(8, minAmp * 0.3);
  for (let x = x0 + 1; x < x1 - 1; x++) {
    const d = g[row + x + 1] - g[row + x - 1];
    const ad = Math.abs(d);
    if (ad < T) continue;
    // いちばん急な所だけを数える
    if (ad < Math.abs(g[row + x] - g[row + x - 2]) || ad <= Math.abs(g[row + x + 2] - g[row + x])) continue;
    const s = d > 0 ? 1 : -1;
    let xa = x, xb = x;
    while (xa > x0 && s * (g[row + xa] - g[row + xa - 1]) > 0) xa -= 1;
    while (xb < x1 - 1 && s * (g[row + xb + 1] - g[row + xb]) > 0) xb += 1;
    const va = g[row + xa], vb = g[row + xb];
    const amp = Math.abs(vb - va);
    if (amp < minAmp || xb - xa < 1) continue;
    const cross = (level) => {
      for (let k = xa; k < xb; k++) {
        const p = g[row + k], q = g[row + k + 1];
        if ((p - level) * (q - level) <= 0 && p !== q) return k + (level - p) / (q - p);
      }
      return xb;
    };
    const wd = Math.abs(cross(va + (vb - va) * 0.9) - cross(va + (vb - va) * 0.1));
    out.push(Math.max(0.5, wd));
    if (slopes) slopes.push(ad / 2); // いちばん急な所の、1px あたりの明るさの段差
    x = xb; // 同じふちを2回数えない
  }
}

/**
 * 1列（縦1本）の中の、字のふちのぼけ幅を集める。上の edgeWidthsInRow を、縦の向きにしたもの（横画の上と下のふち・縦画の先を見る）。
 * 動いている間に写すと、動いた向きにだけ字が流れる。横の向きだけを見ていると、上下に流れたぶれを見落とす（設計メモ 4-17）
 */
function edgeWidthsInCol(g, w, x, y0, y1, minAmp, out, slopes = null) {
  const T = Math.max(8, minAmp * 0.3);
  const w2 = w * 2;
  for (let y = y0 + 1; y < y1 - 1; y++) {
    const i = y * w + x;
    const d = g[i + w] - g[i - w];
    const ad = Math.abs(d);
    if (ad < T) continue;
    // いちばん急な所だけを数える
    if (ad < Math.abs(g[i] - g[i - w2]) || ad <= Math.abs(g[i + w2] - g[i])) continue;
    const s = d > 0 ? 1 : -1;
    let ya = y, yb = y;
    while (ya > y0 && s * (g[ya * w + x] - g[(ya - 1) * w + x]) > 0) ya -= 1;
    while (yb < y1 - 1 && s * (g[(yb + 1) * w + x] - g[yb * w + x]) > 0) yb += 1;
    const va = g[ya * w + x], vb = g[yb * w + x];
    const amp = Math.abs(vb - va);
    if (amp < minAmp || yb - ya < 1) continue;
    const cross = (level) => {
      for (let k = ya; k < yb; k++) {
        const p = g[k * w + x], q = g[(k + 1) * w + x];
        if ((p - level) * (q - level) <= 0 && p !== q) return k + (level - p) / (q - p);
      }
      return yb;
    };
    const wd = Math.abs(cross(va + (vb - va) * 0.9) - cross(va + (vb - va) * 0.1));
    out.push(Math.max(0.5, wd));
    if (slopes) slopes.push(ad / 2);
    y = yb; // 同じふちを2回数えない
  }
}

/**
 * @param {Uint8Array} raw  補正前（まっすぐに直しただけ）
 * @param {Uint8Array} flat 影とむらを取ったもの
 * @returns {{
 *   paper: number, clipFrac: number,            // 紙の明るさ（補正前）・白く飛んだ所の割合
 *   nLines: number, lineH: number, pitch: number, lines: Array<{y0:number,y1:number}>,
 *   edgeW: number, edgeMed: number, edgeN: number, blurRel: number,  // ふちのぼけ幅（px）・字の高さに対する割合
 *   edgeWv: number, edgeVN: number, lineRef: number, blurRelV: number, // 縦の向きのふちのぼけ幅（px）・その数・比べる字の高さ・割合（上下に流れたぶれ）
 *   inkDark: number, faintFrac: number, textTiles: number, faintRows: Array<{y0:number,y1:number}>,
 * }}
 */
export function measureQuality(raw, flat, w, h, opts = {}) {
  const o = { ...QUALITY_DEFAULTS, ...opts };
  // 明るさ（補正前）
  const hist = countLevels(raw, w * h);
  let clip = 0;
  for (let v = 0; v < 256; v++) if (v >= o.CLIP_LEVEL) clip += hist[v]; // 白く飛んだ画素の数（明るさごとの数から数える）
  let acc = 0, paper = 255;
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= w * h * 0.25) { paper = v; break; } }

  // 文字の行（字のある画素の数で見る。黒さで見ると、色あせた行を見落とす）
  const prof = inkCountProfile(flat, w, h, o);
  const { lines } = findLines(prof, { ...o, LINE_FLOOR: o.COUNT_FLOOR });
  const { lineH, pitch } = lineStats(lines);

  // 字の黒さ（場所ごと）と、ふちのぼけ幅
  const x0 = Math.round(w * o.X_MARGIN), x1 = w - x0;
  const colW = (x1 - x0) / o.COLS;
  const widths = [], tileDark = [], faintRows = [];
  const dh = new Uint32Array(256);
  const PAPER = o.PAPER, FLOOR = o.NOISE_FLOOR;
  let textTiles = 0, faintTiles = 0;
  for (const ln of lines) {
    const hgt = ln.y1 - ln.y0 + 1;
    let lineFaint = false;
    for (let c = 0; c < o.COLS; c++) {
      const cx0 = Math.round(x0 + c * colW), cx1 = Math.round(x0 + (c + 1) * colW);
      dh.fill(0);
      let n = 0;
      for (let y = ln.y0; y <= ln.y1; y++) {
        const row = y * w;
        for (let x = cx0; x < cx1; x++) {
          const d = PAPER - flat[row + x];
          if (d >= FLOOR) { dh[d < 255 ? d : 255] += 1; n += 1; }
        }
      }
      if (n < Math.max(6, (cx1 - cx0) * hgt * 0.01)) continue; // この場所には字がない
      let a2 = 0, dark = 0;
      for (let v = 0; v < 256; v++) { a2 += dh[v]; if (a2 >= n * 0.8) { dark = v; break; } }
      textTiles += 1; tileDark.push(dark);
      if (dark < o.FAINT_DARK) { faintTiles += 1; lineFaint = true; }
    }
    if (lineFaint) {
      const last = faintRows[faintRows.length - 1];
      if (last && ln.y0 - last.y1 <= hgt * 2) last.y1 = ln.y1; else faintRows.push({ y0: ln.y0, y1: ln.y1 });
    }
  }
  const inkDark = tileDark.length ? percentile(tileDark, 0.5) : 0;
  const minAmp = Math.max(20, inkDark * o.EDGE_MIN_AMP);
  const slopesH = [], slopesV = [];
  for (const ln of lines) {
    const hgt = ln.y1 - ln.y0 + 1;
    const ya = ln.y0 + Math.floor(hgt * 0.25), yb = ln.y1 - Math.floor(hgt * 0.25);
    const step = Math.max(1, Math.floor(hgt / 8));
    for (let y = ya; y <= yb; y += step) edgeWidthsInRow(flat, w, y, x0, x1, minAmp, widths, slopesH);
  }
  const sortedW = widths.length ? sortedCopy(widths) : null; // 並べ替えは1回だけ
  const edgeW = sortedW ? percentileSorted(sortedW, 0.25) : 0;
  const edgeMed = sortedW ? percentileSorted(sortedW, 0.5) : 0;
  // 縦の向きのふち。行ごとに、行の上下（となりの行との、まんなかまで）を、縦に何本か拾う
  const widthsV = [];
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const hgt = ln.y1 - ln.y0 + 1;
    const pad = Math.max(2, Math.round(hgt * o.V_PAD));
    const ya = Math.max(1, ln.y0 - pad, i ? Math.ceil((lines[i - 1].y1 + ln.y0) / 2) : 0);
    const yb = Math.min(h - 2, ln.y1 + pad, i < lines.length - 1 ? Math.floor((ln.y1 + lines[i + 1].y0) / 2) : h - 1);
    const step = Math.max(2, Math.floor(hgt / o.V_COLS_PER_LINE_H));
    for (let x = x0 + step; x < x1 - 1; x += step) edgeWidthsInCol(flat, w, x, ya, yb, minAmp, widthsV, slopesV);
  }
  const edgeWv = widthsV.length ? percentile(widthsV, 0.25) : 0;
  // 比べる字の高さ。上下に大きく流れると、行と行がつながって、字の高さが、でたらめに大きく出る。紙の幅に対して、ありえない高さは使わない
  const lineRef = lineH ? Math.min(lineH, w * o.LINE_REF_MAX) : 0;
  return {
    paper, clipFrac: clip / (w * h),
    nLines: lines.length, lineH, pitch, lines,
    edgeW, edgeMed, edgeN: widths.length, blurRel: lineH ? edgeW / lineH : 0,
    edgeWv, edgeVN: widthsV.length, lineRef, blurRelV: lineRef ? edgeWv / lineRef : 0,
    slopeH: slopesH.length ? percentile(slopesH, o.SLOPE_PCT) : 0, slopeV: slopesV.length ? percentile(slopesV, o.SLOPE_PCT) : 0,
    inkDark, faintFrac: textTiles ? faintTiles / textTiles : 0, textTiles, faintRows,
  };
}

// 合格ライン（どれも仮。実験で決める）
export const JUDGE_DEFAULTS = {
  MAX_TILT: 15,       // 紙の傾き（度）。手に持ってかざすと、10度をこえて傾くことが多い（実際の iPhone の画面収録では、8〜18度。設計メモ 4-16）。前の 12 だと、手に持った紙の多くが「傾いています」で止まる。
                      // 見つけた傾きは、16度あたりで頭打ちになる（本当は 18〜22度でも、16度台と出る）ので、線は、その手前に置く。18 まで通すと、折れた紙を回した 1,200場面で、案内なしで欠ける場面が 0 → 2 に増えた
  TILT_CLEAN: 12,     // この傾きをこえる紙は、ふちがそろっているときだけ通す（下の TILT_MAX_BULGE）
  TILT_MAX_BULGE: 0.3, // 〃。切りそろえた行（ふちが、線より外へ出ていた行）の割合が、これより多いときは「傾いています」。傾いて折れた紙で、ふちを取りちがえた場面は 0.77〜0.79・ちゃんと撮れた場面は、9割が 0.01 まで（設計メモ 4-16）
  MAX_COVER: 0.04,    // 指などで隠れた・へこんだ行の割合
  MIN_LINE_H: 14,     // 字の高さ（px）。これより小さいと「遠い」
  MAX_BLUR_REL: 0.12, // ふちのぼけ幅 ÷ 字の高さ。これより大きいと「ぶれ・ピント」
  MIN_PAPER: 105,     // 紙の明るさ。これより暗いと「暗い」
  MAX_CLIP: 0.6,      // 白く飛んだ所の割合
  MAX_FAINT: 0.25,    // 字が薄い所の割合。これより多いと「目視の袋へ」
  MIN_INK: 50,        // 全体の字の黒さ。これより薄いと「目視の袋へ」（本物の、ふつうに読めるレシートは 81〜90 だった。FAINT_DARK より、小さくしておく）
  THIN_INK: 110,      // 全体の字の黒さがこれより小さく、
  FAR_FAINT_LINE_H: 24, // 字の高さもこれより小さいときは、色あせではなく「遠くて字が細い」とみて「近づけて」にする
  MAX_RETRY: 2,       // 「もう一度」がこの回数続いたら「目視の袋へ」
};

/** 理由の言葉（画面に出す） */
export const REASON_TEXT = {
  no_paper: '紙が見つかりません。レシートを画面に入れてください',
  bright_bg: 'まわりが明るくて、紙のふちが分かりません。紙より暗い色の所で撮ってください',
  low_contrast: '紙とまわりの見分けがつきません。紙より暗い色の所で撮ってください',
  too_small: '紙が小さく写っています。近づけてください',
  no_seed: '紙の形が分かりません。縦にしてください',
  side_clipped: '紙が画面からはみ出しています。少し離してください',
  sideways: 'レシートが横向きです。縦にしてください',
  tilt: '紙が傾いています。まっすぐにしてください',
  covered: '指や物が、紙にかかっています',
  far: '字が小さく写っています。近づけてください',
  blur: 'ぶれているか、ピントが合っていません',
  dark: '暗すぎます',
  blown: '明るすぎて、白く飛んでいます',
  no_text: '字が見つかりません',
  faint: '字が薄い所があります',
};

/**
 * 傾きすぎか。その場の判定（下の judgePhoto）と、かざしている間の案内（session.js の look）が、同じ決まりを使う。
 * MAX_TILT をこえたら、傾きすぎ。TILT_CLEAN をこえた紙は、切りそろえた行が多いときも、傾きすぎ（ふちを取りちがえているおそれ）。
 * @param {object} band  見つけた紙（detectBand の答え。found のもの）
 */
export function tooTilted(band, thresholds = {}) {
  const t = { ...JUDGE_DEFAULTS, ...thresholds };
  const a = Math.abs(band.tiltDeg || 0);
  if (a > t.MAX_TILT) return true;
  if (a <= t.TILT_CLEAN) return false;
  const rows = Math.max(1, band.yBottom - band.yTop + 1);
  return (band.bulgeRows || 0) / rows > t.TILT_MAX_BULGE;
}

/**
 * その場の判定。ok（済みの袋）／retry（もう一度）／manual（目視の袋へ）。
 * @param {{ band: object, quality?: object, attempt?: number }} input  attempt は、この紙で「もう一度」になった回数
 * @returns {{ verdict: 'ok'|'retry'|'manual', reasons: string[], texts: string[] }}
 */
export function judgePhoto({ band, quality = null, attempt = 0 }, thresholds = {}) {
  const t = { ...JUDGE_DEFAULTS, ...thresholds };
  const retry = [], manual = [];
  if (!band || !band.found) retry.push((band && band.why) || 'no_paper');
  else {
    if (band.sideClipped) retry.push(band.sideways ? 'sideways' : 'side_clipped');
    if (tooTilted(band, t)) retry.push('tilt');
    const rows = Math.max(1, band.yBottom - band.yTop + 1);
    if (((band.hiddenRows || 0) + (band.dentRows || 0)) / rows > t.MAX_COVER) retry.push('covered');
    if (quality) {
      const q = quality;
      if (q.paper < t.MIN_PAPER) retry.push('dark');
      if (q.clipFrac > t.MAX_CLIP) retry.push('blown');
      if (!q.nLines) retry.push('no_text');
      else {
        if (q.lineH < t.MIN_LINE_H) retry.push('far');
        if (q.blurRel > t.MAX_BLUR_REL) retry.push('blur');
        // 字が薄く見える理由は3つある。ぼけ（上で「もう一度」になる）・遠くて字が細い・本当に色あせている。
        // 遠いときは、全体がまんべんなく薄い。色あせは、濃い所が残っていることが多い。
        if (q.faintFrac > t.MAX_FAINT || q.inkDark < t.MIN_INK) {
          const thinEverywhere = q.inkDark < t.THIN_INK && q.lineH < t.FAR_FAINT_LINE_H;
          if (thinEverywhere) { if (!retry.includes('far')) retry.push('far'); } else manual.push('faint');
        }
      }
    }
  }
  let verdict = 'ok', reasons = [];
  if (retry.length) { verdict = attempt >= t.MAX_RETRY ? 'manual' : 'retry'; reasons = retry; }
  else if (manual.length) { verdict = 'manual'; reasons = manual; }
  return { verdict, reasons, texts: reasons.map((r) => REASON_TEXT[r] || r) };
}
