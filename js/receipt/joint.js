// つなぎ目の判定。前の写真（上）と次の写真（下）が、同じレシートの続きとして重なっているかを見る。
// 文字は読まない。行の並びが作るしま模様（行ごとの黒さ）で候補を出し、重なった所の絵そのものを比べて確かめる。
// 入力は、まっすぐに直して影を取ったグレー（同じ幅にそろえておく）。画面なしで動く。
//
// 結果（status）
//   joined     … つながった
//   same_place … つながっているが、ほとんど同じ所を撮っている（進んでいない）
//   ambiguous  … 候補が2つ以上あって決められない（同じような行のくり返し）
//   blank      … 重なりそうな所が空白だけで、判定できない
//   no_match   … 重なっていない（ずらしすぎ・別のレシート）

import { PROFILE_DEFAULTS, darkProfile, findLines, lineStats } from './profile.js';

export const JOINT_DEFAULTS = {
  ...PROFILE_DEFAULTS,
  MIN_OVERLAP_LINES: 2.2, // 重なりは、行の送りの何倍以上あればよいか
  MIN_OVERLAP_PX: 24,
  CAND: 5,                // 確かめる候補の数
  PROFILE_MIN: 0.45,      // しま模様の一致が、これ以上のずらし方を候補にする
  SCORE_MIN: 0.6,         // 絵の一致が、これ以上なら「つながった」
  MARGIN_MIN: 0.12,       // 2番目の候補との差が、これより小さいと、つながったことにしない
  AMBIG_MIN: 0.85,        // 差が小さいとき、点数がこれ以上なら「あいまい」（同じ行のくり返し）。低ければ「重なっていない」
  COLS: 96,               // 絵を比べるときの、横の細かさ
  SHIFT_X: 2, SHIFT_Y: 3, // 絵を比べるときに、ずれを許す幅
  SAME_FRAC: 0.85,        // 重なりが、次の写真のこの割合以上なら「同じ所」
  BLANK_VAR: 0.25,        // しま模様のばらつきが、これより小さい所は「空白」
  BLANK_ROW: 0.6,         // 黒さが、これより小さい行は「白い行」（切る場所の候補）
  SURE_SCORE: 0.9,        // 向きを決めるとき、点数がこれ以上なら、反対の向きは試さない
};

function ncc1(a, ia, b, ib, n, blankVar) {
  let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let k = 0; k < n; k++) { const x = a[ia + k], y = b[ib + k]; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y; }
  const va = saa - (sa * sa) / n, vb = sbb - (sb * sb) / n;
  if (va < n * blankVar || vb < n * blankVar) return null; // どちらかが空白
  return (sab - (sa * sb) / n) / Math.sqrt(va * vb);
}

/** 横を cols 本にまとめた「黒さ」の絵（cols × h） */
function reduceCols(g, w, h, cols, o) {
  const x0 = Math.round(w * o.X_MARGIN), x1 = w - x0;
  const out = new Float32Array(cols * h);
  const bw = (x1 - x0) / cols;
  for (let y = 0; y < h; y++) {
    for (let c = 0; c < cols; c++) {
      const a = Math.floor(x0 + c * bw), b = Math.max(a + 1, Math.floor(x0 + (c + 1) * bw));
      let acc = 0;
      for (let x = a; x < b; x++) { const d = o.PAPER - g[y * w + x] - o.NOISE_FLOOR; if (d > 0) acc += d; }
      out[y * cols + c] = acc / (b - a);
    }
  }
  return out;
}

// 絵ごとの下ごしらえ（しま模様・行の送り・横をまとめた絵）を、覚えておく。
// 同じ絵を、向きを変えて2回・前の件の写しと何回も比べるので、そのたびに作り直さない（中身は、作り直したときと同じ）。
// 覚えは、絵（{ g, w, h } の入れ物）が捨てられたら、一緒に消える。絵の中身を書きかえたら、新しい入れ物にすること。
const prepCache = new WeakMap();
const PREP_KEYS = ['PAPER', 'NOISE_FLOOR', 'X_MARGIN', 'LINE_MIN_ROWS', 'LINE_THR', 'LINE_FLOOR', 'COLS'];
function prepOf(img, o) {
  let key = `${img.w}x${img.h}`;
  for (const k of PREP_KEYS) key += `|${o[k]}`;
  let c = prepCache.get(img);
  if (!c || c.key !== key || c.g !== img.g) { c = { key, g: img.g, prof: null, stats: null, cols: null }; prepCache.set(img, c); }
  return c;
}
/** 行ごとの黒さ（darkProfile） */
function profOf(img, o) {
  const c = prepOf(img, o);
  if (!c.prof) c.prof = darkProfile(img.g, img.w, img.h, o);
  return c.prof;
}
/** 行の高さ・行の送り（lineStats） */
function statsOf(img, o) {
  const c = prepOf(img, o);
  if (!c.stats) c.stats = lineStats(findLines(profOf(img, o), o).lines);
  return c.stats;
}
/** 横を COLS 本にまとめた絵（reduceCols） */
function colsOf(img, o) {
  const c = prepOf(img, o);
  if (!c.cols) c.cols = reduceCols(img.g, img.w, img.h, o.COLS, o);
  return c.cols;
}

/** 絵の一致（A の d 行目に、B の 0 行目が来る。B を横に dx ずらす） */
function ncc2(A, hA, B, hB, cols, d, dx) {
  const j0 = Math.max(0, -d), j1 = Math.min(hB, hA - d);
  const c0 = Math.max(0, -dx), c1 = Math.min(cols, cols - dx);
  const n = (j1 - j0) * (c1 - c0);
  if (n < 64) return -1;
  let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let j = j0; j < j1; j++) {
    const ra = (d + j) * cols, rb = j * cols + dx;
    for (let c = c0; c < c1; c++) { const x = A[ra + c], y = B[rb + c]; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y; }
  }
  const va = saa - (sa * sa) / n, vb = sbb - (sb * sb) / n;
  if (va <= 1e-6 || vb <= 1e-6) return -1;
  return (sab - (sa * sb) / n) / Math.sqrt(va * vb);
}

/** 幅をそろえる（たても同じ割合で変える） */
export function resizeGray(img, newW) {
  const { g, w, h } = img;
  if (newW === w) return img;
  const k = w / newW, newH = Math.max(1, Math.round(h / k));
  const out = new Uint8Array(newW * newH);
  for (let y = 0; y < newH; y++) {
    const sy = Math.min(h - 1.001, Math.max(0, (y + 0.5) * k - 0.5)), y0 = Math.floor(sy), fy = sy - y0;
    for (let x = 0; x < newW; x++) {
      const sx = Math.min(w - 1.001, Math.max(0, (x + 0.5) * k - 0.5)), x0 = Math.floor(sx), fx = sx - x0;
      const i = y0 * w + x0;
      out[y * newW + x] = (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + w] * (1 - fx) + g[i + w + 1] * fx) * fy;
    }
  }
  return { g: out, w: newW, h: newH };
}

/**
 * a（上の写真）の下と、b（下の写真）の上が、重なっているかを見る。
 * @param {{g:Uint8Array,w:number,h:number}} a
 * @param {{g:Uint8Array,w:number,h:number}} b  幅が違えば、a の幅にそろえる
 * @returns {{
 *   found: boolean, status: string,
 *   offset?: number,    // b の 0 行目が、a の何行目に当たるか
 *   overlap?: number,   // 重なっている行の数
 *   score?: number, second?: number|null, profileScore?: number,
 *   cutA?: number, cutB?: number, cutInText?: boolean, // a は cutA 行目の手前まで、b は cutB 行目から使えば、行がだぶらない
 *   pitch?: number, scaleB?: number,
 * }}
 */
export function findJoint(a, b, opts = {}) {
  return jointCore(a, b, { ...JOINT_DEFAULTS, ...opts }, false);
}

/**
 * findJoint の中身。quick が true のときは、status（つながったか・同じ所か・だめか）だけを正しく出す。
 * 「2番目の候補との差が小さいので、つながったことにしない」と分かった所で、残りの計算をやめる
 * （2番目の点数は、調べるほど上がるだけなので、答えは変わらない）。そのぶん、second は途中までの値になる。
 */
function jointCore(a, b, o, quick) {
  const scaleB = b.w / a.w;
  if (b.w !== a.w) b = resizeGray(b, a.w);
  const hA = a.h, hB = b.h, w = a.w;
  const pA = profOf(a, o), pB = profOf(b, o);
  const st = statsOf(a, o);
  const pitch = st.pitch || (st.lineH ? st.lineH * 1.6 : 30);
  const minOv = Math.max(o.MIN_OVERLAP_PX, Math.round(pitch * o.MIN_OVERLAP_LINES));
  const maxOv = Math.min(hA, hB);
  if (maxOv < minOv) return { found: false, status: 'no_match', pitch, scaleB };

  // 1) しま模様で候補を出す
  const s = new Float32Array(maxOv + 1).fill(-2);
  let anyText = false;
  for (let L = minOv; L <= maxOv; L++) {
    const v = ncc1(pA, hA - L, pB, 0, L, o.BLANK_VAR);
    if (v == null) continue;
    anyText = true; s[L] = v;
  }
  if (!anyText) return { found: false, status: 'blank', pitch, scaleB };
  const peaks = [];
  for (let L = minOv; L <= maxOv; L++) {
    if (s[L] < o.PROFILE_MIN) continue;
    if ((L > minOv && s[L - 1] > s[L]) || (L < maxOv && s[L + 1] >= s[L])) continue;
    peaks.push({ L, p: s[L] });
  }
  peaks.sort((x, y) => y.p - x.p);
  const cands = [];
  for (const pk of peaks) {
    if (cands.some((c) => Math.abs(c.L - pk.L) < pitch / 3)) continue;
    cands.push(pk);
    if (cands.length >= o.CAND) break;
  }
  if (!cands.length) {
    // 重なりそうな所（a の最後・b の最初）が空白だけなら、判定できない
    const tailBlank = ncc1(pA, hA - minOv, pA, hA - minOv, minOv, o.BLANK_VAR) == null;
    const headBlank = ncc1(pB, 0, pB, 0, minOv, o.BLANK_VAR) == null;
    return { found: false, status: tailBlank || headBlank ? 'blank' : 'no_match', pitch, scaleB };
  }

  // 2) 絵そのものを比べて確かめる
  const A2 = colsOf(a, o), B2 = colsOf(b, o);
  for (const c of cands) {
    c.score = -1; c.d = hA - c.L;
    for (let dy = -o.SHIFT_Y; dy <= o.SHIFT_Y; dy++) for (let dx = -o.SHIFT_X; dx <= o.SHIFT_X; dx++) {
      const d = hA - c.L + dy;
      if (d < 0 || d >= hA) continue;
      const v = ncc2(A2, hA, B2, hB, o.COLS, d, dx);
      if (v > c.score) { c.score = v; c.d = d; }
    }
  }
  cands.sort((x, y) => y.score - x.score);
  const best = cands[0];
  // 2番目の候補の点数。ほかの候補と、「1行・2行ずらした所」の点数のうち、いちばん高いもの。
  // 本当のつなぎ目なら、1行ずらすと字が合わなくなって点数が大きく下がる。
  // 重なっていない写真どうしは、どこで比べても同じくらいの点数になる（行の並び方が似ているだけ）。
  const rival = cands.find((c) => c !== best && Math.abs(c.d - best.d) > pitch / 2) || null;
  let second = rival ? rival.score : -1;
  // もう「つながったことにしない」と決まっているか（点数が足りない・2番目との差が小さい）
  const settled = () => best.score < o.SCORE_MIN || (second >= 0 && best.score - second < o.MARGIN_MIN);
  if (!(quick && settled())) {
    scan: for (const k of [-2, -1, 1, 2]) {
      const d0 = Math.round(best.d + k * pitch);
      if (d0 < 0 || Math.min(hA - d0, hB) < minOv / 2) continue;
      for (let dy = -o.SHIFT_Y; dy <= o.SHIFT_Y; dy++) for (let dx = -o.SHIFT_X; dx <= o.SHIFT_X; dx++) {
        const d = d0 + dy;
        if (d < 0 || d >= hA) continue;
        const v = ncc2(A2, hA, B2, hB, o.COLS, d, dx);
        if (v > second) { second = v; if (quick && settled()) break scan; }
      }
    }
  }
  const overlap = Math.min(hA - best.d, hB);
  const base = { offset: best.d, overlap, score: best.score, second: second >= 0 ? second : null, profileScore: best.p, pitch, scaleB };
  if (best.score < o.SCORE_MIN) return { found: false, status: 'no_match', ...base };
  if (second >= 0 && best.score - second < o.MARGIN_MIN) return { found: false, status: best.score >= o.AMBIG_MIN ? 'ambiguous' : 'no_match', ...base };

  // 3) 切る場所（重なりの中の白い行。まんなかに近いもの）
  let cutB = Math.round(overlap / 2), cutInText = true, bestDist = Infinity, run = -1;
  for (let j = 0; j <= overlap; j++) {
    const white = j < overlap && pA[best.d + j] < o.BLANK_ROW && pB[j] < o.BLANK_ROW;
    if (white && run < 0) run = j;
    if (!white && run >= 0) {
      const mid = Math.round((run + j - 1) / 2), dist = Math.abs(mid - overlap / 2);
      if (dist < bestDist) { bestDist = dist; cutB = mid; cutInText = false; }
      run = -1;
    }
  }
  const status = overlap >= hB * o.SAME_FRAC ? 'same_place' : 'joined';
  return { found: status === 'joined', status, ...base, cutA: best.d + cutB, cutB, cutInText };
}

/**
 * 撮る向きが分からないとき用。「b は a の下の続き」と「b は a の上の続き」の両方を試す。
 * @returns {object} findJoint の結果に order（'down'：下へ進んだ／'up'：上へ進んだ）を足したもの
 */
export function findJointEither(a, b, opts = {}) {
  const o = { ...JOINT_DEFAULTS, ...opts };
  // 「つながった」と「同じ所」は、どちらも絵が合ったという答え
  const sure = (j) => j.status === 'joined' || j.status === 'same_place';
  const down = { ...findJoint(a, b, opts), order: 'down' };
  if (sure(down) && down.score >= o.SURE_SCORE) return down;
  const up = { ...findJoint(b, a.w === b.w ? a : resizeGray(a, b.w), opts), order: 'up' };
  // 両方の向きで合ったときは、点数の高いほうを採る。
  // （ほぼ同じ所を撮った2枚は、反対の向きでも、行の並びが似ているだけで「つながった」に見えることがある）
  if (sure(down) && sure(up)) return up.score > down.score ? up : down;
  if (sure(down)) return down;
  if (sure(up)) return up;
  // どちらもだめなとき: 理由がはっきりしているほうを返す
  const rank = { ambiguous: 3, blank: 2, no_match: 1 };
  return (rank[up.status] || 0) > (rank[down.status] || 0) ? up : down;
}

/**
 * 2枚が「同じ紙の、重なる所を撮ったもの」か（どちらかの向きで、つながった・同じ所）。
 * findJointEither の status が joined か same_place になるときに true。答えは同じで、こちらのほうが速い
 * （つなぐ場所や点数までは要らないときに使う。たとえば「いま撮ったレシートを、もう一度撮っていないか」）。
 */
export function samePaper(a, b, opts = {}) {
  const o = { ...JOINT_DEFAULTS, ...opts };
  const sure = (j) => j.status === 'joined' || j.status === 'same_place';
  if (sure(jointCore(a, b, o, true))) return true;
  return sure(jointCore(b, a.w === b.w ? a : resizeGray(a, b.w), o, true));
}
