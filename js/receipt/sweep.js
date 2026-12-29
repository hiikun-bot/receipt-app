// なぞり撮りの進行の係。手に持ったレシートを「かざして、なぞって、どけたら、1件おわり」にする（設計メモ 4-17）。
// 画面もカメラも使わない（決めるだけ）。session.js と同じ呼び方（look・take・endHere …）で使えるので、flow.js は、どちらでも動く。
//
// なぜ、session.js と別にしたか:
//   手に持った長いレシートは、折れて波うち、折り目の影が落ち、上のはしを指でつまむ。紙のふちの形で「撮ってよいか」を決めると、
//   字は、はっきり写っているのに、47秒で1枚も撮れなかった（実際の iPhone の画面収録。2026-12-29）。
//   そこで、ふちの形では止めない。「字が、ぶれずに写っているか」だけで残し、動いた分だけ、次を撮る。
//
// 決まり
//   ・残す写真は、いつもコマの全体（切り出した絵は、紙の一部だけのことがある）。保存は、画面の側が行う（out.whole が false のとき）
//   ・「済み」にするのは、1枚に、紙の上と下のはしが見えていて、その先に字が続いていないときだけ。ほかは、どれも「待ち置き」
//     （全部撮れているかは、あとで、中身を読んで確かめる。ここでは「全部撮れた」とは言わない）
//   ・質問はしない（pending は、いつも無い）。ぶれた1枚は、だまって撮り直す
//
// 数字（SWEEP_DEFAULTS）は、どれも仮。

import { detectBand, toGraySat } from './band.js';
import { samePaper } from './joint.js';
import { JUDGE_DEFAULTS, REASON_TEXT } from './quality.js';

export const SWEEP_DEFAULTS = {
  FIRST_MS: 150,      // 字のある紙が、これだけ続けて見えたら、1枚目を撮る（待つと、その間になぞり始めて、頭の行を撮りのがす。全体が入ったら、あとで「済み」になる）
  REST_MOVE: 0.05,    // 前に残してから、これだけ動いて、
  REST_SPEED: 0.008,  // 〃 1コマの動きが、これより小さくなったら（手を止めた）、そこも1枚残す（おしりの行を撮りのがさない）
  STEP: 0.2,          // 前に残した1枚から、画面の高さのこの割合だけ動いたら、次を撮る
  GAP_MS: 350,        // 残した1枚と次の1枚の間を、少なくともこれだけあける
  RETRY_MS: 150,      // ぶれた1枚のあと、次に撮るまでの間
  REARM_MS: 500,      // 「済み」のあと、紙がこれだけ見えなくなったら、次のレシートを受け付ける
  CENTER_MIN: 0.25,   // 紙の形が分からないコマでも、まんなかの行の、この割合より多くに字があれば「まだ、かざしている」
  GONE_MS: 1000,      // 字のある紙が、これだけ見えなくなったら、1件おわり
  WHOLE_TRY_MS: 400,  // 1枚に全体が見えているとき、撮り直してみる間隔
  WHOLE_TRIES: 6,     // 〃 その回数
  HAVE_MATCH: 0.8,    // 前に残したどれかと、ほとんどずれずに（HAVE_SHIFT）、これより合っていれば「もう撮れている所」＝撮らない（行ったり来たり、なぞったとき）
  HAVE_SHIFT: 0.06,
  FIRST_LINES: 5,     // 1枚目は、字の行が、これだけ見分けられること（箱・雑誌・床などを、レシートとして撮りはじめない）
  FIRST_LINE_H: 0.1,  // 〃 字の高さが、紙の幅の、この割合まで
  MAX_SHOTS: 40,      // 1件で残す枚数の上限
  SURE_MS: 1200,      // 前に残してから、これだけたって、絵が変わっていれば（SURE_MATCH）、動いた量によらず、次を撮る（量の取りちがえで、途中を撮りのがさない）
  SURE_MATCH: 0.7,    // 〃 ずらさずに重ねた一致が、これより低ければ「絵が変わった」
  MATCH_MIN: 0.5,     // コマどうしの絵の一致が、これより低いと「どれだけ動いたか分からない」＝動いたとみて、次を撮る
  TEXT_EDGE: 0.16,    // 字のふちとみる、横どなりの明るさの差（その行の紙の明るさに対して）
  TEXT_ROW: 0.05,     // 字のふちの画素が、この割合より多い行を「字のある行」とみる
  TEXT_MIN: 0.12,     // 帯の行のうち、字のある行が、この割合より多ければ「字のある紙」
  BEYOND_ROWS: 8,     // はしの先に、字のある行が、これだけあれば「紙が続いている」
  SMEAR_MAX: 2.0,     // 字のふちの急さの比（横÷縦、縦÷横の大きいほう）。これより大きいと、流れてぶれている
  LINE_MAX: 0.12,     // 「済み」にしてよい、字の高さの上限（紙の幅に対して）。これより大きいのは、行が見分けられていない
  INK_FIRST: 26,      // 1枚目は、「印刷の字」のこまが、これだけつながっていること（キーボード・机・箱・部屋を、レシートとまちがえない）
  INK_HERE: 24,       // 撮っている途中は、これだけあれば「まだ、かざしている」
  INK_TILE: 12,       // 〃 こまの大きさ（小さな写しの画素）
  INK_REACH: 5,       // 〃 細い線とみる太さ（左右それぞれ、この画素の中に、明るい地があること）
  INK_DARK: 0.2,      // 〃 地より、これだけ暗ければ、線
  INK_FRAC: 0.06,     // 〃 こまの中の、線の画素の割合
  INK_SAT: 0.45,      // 〃 地の色の濃さの上限（木の机・段ボールを外す）
  INK_FLAT: 0.07,     // 〃 地のざらつき（明るさのむら÷明るさ）の上限。紙は 0.04〜0.06、光の当たった木の机は 0.07〜0.09（2026-12-29 の本物）
  STUCK: 10,          // うまく撮れないのが、この回数つづいたら、理由を画面に出す
};

export const SWEEP_TEXT = {
  place: 'レシートをかざしてください',
  hold: 'そのまま、かざしてください',
  sweep: '撮れました。続きがあれば、ゆっくりずらしてください。終わったら、紙をどけてください',
  wait: '撮れました。待ち置きへ',
  done: '全体が撮れました。済みの袋へ',
  manual: '目視の袋へ',
  same_again: 'このレシートは、いま撮ったものと同じです',
  full: 'たくさん撮れました。紙をどけると、このレシートは終わりです',
  next: '次のレシートをどうぞ',
};
const BAG_TONE = { done: 'good', wait: 'good', manual: 'bad' };
const FATAL = ['blur', 'dark', 'blown', 'no_text', 'far']; // 字が読めないおそれのある理由。これだけは、残さない

/** 字のある行か（横どなりとの明るさの差が、紙の明るさに対して大きい画素の割合で見る。色の濃い所＝木目・手は、数えない） */
function textRow(gray, sat, w, y, x0, x1, o) {
  const row = y * w;
  let hi = 0, n = 0, e = 0;
  for (let x = x0; x <= x1; x++) if (gray[row + x] > hi) hi = gray[row + x];
  if (hi < 50) return false;
  const T = Math.max(10, hi * o.TEXT_EDGE);
  for (let x = x0 + 1; x < x1; x++) { n += 1; if (Math.abs(gray[row + x + 1] - gray[row + x - 1]) > T && sat[row + x] < 70) e += 1; }
  return n > 8 && e / n > o.TEXT_ROW;
}

/** 帯の中の、字のある行の割合と、上・下のはしの先の、字のある行の数 */
export function textAround(frame, band, opts = {}) {
  const o = { ...SWEEP_DEFAULTS, ...opts };
  const { w, h } = frame;
  const { gray, sat } = toGraySat(frame.rgba, w, h);
  const { left, right, yTop, yBottom, widthPx } = band;
  const inset = widthPx * 0.08;
  const at = (y) => {
    const x0 = Math.max(1, Math.round(left.a * y + left.b + inset)), x1 = Math.min(w - 2, Math.round(right.a * y + right.b - inset));
    return x1 - x0 > 10 && textRow(gray, sat, w, y, x0, x1, o);
  };
  let inside = 0, above = 0, below = 0;
  for (let y = yTop; y <= yBottom; y++) if (at(y)) inside += 1;
  const reach = Math.round(widthPx * 1.2), skip = Math.max(3, Math.round(widthPx * 0.03)); // はしの線そのものは、数えない
  for (let y = yTop - skip; y >= Math.max(0, yTop - reach); y--) if (at(y)) above += 1;
  for (let y = yBottom + skip; y <= Math.min(h - 1, yBottom + reach); y++) if (at(y)) below += 1;
  return { frac: inside / Math.max(1, yBottom - yTop + 1), above, below };
}

/**
 * 印刷の字が並んでいる広さ。コマを小さなこまに分けて、「明るくて色のうすい地に、細い暗い線」があるこまを数え、いちばん大きなつながりを返す。
 *   キーボード（暗い地に白い字・太い境目）・木目（色が濃い・横に長いすじ）・部屋の物は、ほとんど数えない。
 *   2026-12-29 の本物の収録: レシート まん中 189／キーボード・机・部屋 最大 20（設計メモ 4-18）
 */
export function inkArea(frame, opts = {}) {
  const o = { ...SWEEP_DEFAULTS, ...opts };
  const { rgba, w, h } = frame, T = o.INK_TILE, R = o.INK_REACH, cw = Math.floor(w / T), ch = Math.floor(h / T);
  const g = new Uint8Array(w * h), hit = new Uint8Array(cw * ch), hist = new Uint16Array(256), per = T * T;
  for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
    const x0 = cx * T, y0 = cy * T;
    hist.fill(0);
    for (let y = y0; y < y0 + T; y++) for (let x = x0; x < x0 + T; x++) hist[g[y * w + x]] += 1;
    let hi = 255, left = Math.round(per * 0.1);
    while (hi > 0 && (left -= hist[hi]) >= 0) hi -= 1; // 明るいほうから1割の所＝地の明るさ
    if (hi < 60) continue;
    const paper = hi * 0.8, side = hi * 0.75, deep = hi * o.INK_DARK;
    let ink = 0, base = 0, sat = 0, sum = 0, sq = 0;
    for (let y = y0; y < y0 + T; y++) for (let x = x0; x < x0 + T; x++) {
      const i = y * w + x, v = g[i];
      if (v > paper) { base += 1; sum += v; sq += v * v; const p = i * 4, a = rgba[p], b = rgba[p + 1], c = rgba[p + 2], mx = Math.max(a, b, c); sat += (mx - Math.min(a, b, c)) / mx; continue; }
      if (x < R || x >= w - R) continue;
      let l = 0, r = 0;
      for (let k = 1; k <= R; k++) { if (g[i - k] > l) l = g[i - k]; if (g[i + k] > r) r = g[i + k]; }
      const m = l < r ? l : r;
      if (m > side && m - v > deep) ink += 1;
    }
    if (ink >= per * o.INK_FRAC && base >= per * 0.5 && sat < base * o.INK_SAT && sq / base - (sum / base) ** 2 <= (hi * o.INK_FLAT) ** 2) hit[cy * cw + cx] = 1;
  }
  let best = 0;
  const stack = [];
  for (let i = 0; i < hit.length; i++) {
    if (!hit[i]) continue;
    let n = 0; hit[i] = 0; stack.push(i);
    while (stack.length) {
      const k = stack.pop(), x = k % cw, y = (k - x) / cw; n += 1;
      for (let b = Math.max(0, y - 2); b <= Math.min(ch - 1, y + 2); b++) for (let a = Math.max(0, x - 2); a <= Math.min(cw - 1, x + 2); a++) { const j = b * cw + a; if (hit[j]) { hit[j] = 0; stack.push(j); } }
    }
    if (n > best) best = n;
  }
  return best;
}

/** コマを、粗い明るさの絵（たて 160 ほど）にする。動いた量を見る用 */
export function coarse(frame) {
  const k = Math.max(1, Math.round(frame.h / 160)), w = Math.floor(frame.w / k), h = Math.floor(frame.h / k);
  const g = new Float32Array(w * h), { rgba } = frame;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0;
    for (let j = 0; j < k; j++) { let p = ((y * k + j) * frame.w + x * k) * 4; for (let i = 0; i < k; i++, p += 4) a += rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29; }
    g[y * w + x] = a / (k * k * 256);
  }
  return { g, w, h };
}

/** a から b へ、たてに何割動いたか（画面の高さに対して）。match は、いちばん合う所の一致（-1〜1） */
export function frameShift(a, b, reach = 0.55) {
  if (!a || !b || a.w !== b.w || a.h !== b.h) return { shift: 1, match: 0, match0: 0 };
  const { w, h } = a;
  const x0 = Math.round(w * 0.22), x1 = Math.round(w * 0.78), mdx = Math.max(2, Math.round(w * 0.1)), mdy = Math.round(h * reach);
  const score = (dy, dx, st) => {
    let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (let y = Math.max(0, -dy); y < Math.min(h, h - dy); y += st) for (let x = x0; x < x1; x += st) {
      const p = a.g[y * w + x], q = b.g[(y + dy) * w + x + dx];
      n += 1; sa += p; sb += q; saa += p * p; sbb += q * q; sab += p * q;
    }
    const va = saa - (sa * sa) / n, vb = sbb - (sb * sb) / n;
    return va < n || vb < n ? 0 : (sab - (sa * sb) / n) / Math.sqrt(va * vb);
  };
  let best = -1, by = 0, bx = 0;
  // たては、1つずつ全部ためす（レシートは同じような行のくり返しなので、とばすと、行の間隔の分だけ、ずれた所を選ぶ）
  for (let dy = -mdy; dy <= mdy; dy++) for (let dx = -mdx; dx <= mdx; dx += 2) { const s = score(dy, dx, 3); if (s > best) { best = s; by = dy; bx = dx; } }
  let fine = -1, fy = by, m0 = -1;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) m0 = Math.max(m0, score(dy, dx, 2));
  for (let dy = by - 1; dy <= by + 1; dy++) for (let dx = bx - 1; dx <= bx + 1; dx++) { if (Math.abs(dy) > mdy) continue; const s = score(dy, dx, 2); if (s > fine) { fine = s; fy = dy; } }
  return { shift: fy / h, match: fine, match0: m0 };
}

/** 流れたぶれの大きさ（1＝流れていない） */
export function smearOf(q) {
  if (!q || !(q.slopeH > 0) || !(q.slopeV > 0)) return 1;
  return Math.max(q.slopeH / q.slopeV, q.slopeV / q.slopeH);
}

export function createSweepSession(opts = {}) {
  const o = { ...SWEEP_DEFAULTS, ...opts };
  const judgeT = { ...JUDGE_DEFAULTS, ...(opts.thresholds || {}) };
  const receipts = [];
  let seq = 0, phase = 'idle', cur = null, prevDone = null, skipSame = false;
  let seenSince = null, goneSince = null, goneTicks = 0, nextAt = 0, lastTryAt = -1e9, tries = 0, fails = 0, lastWhy = null;
  let keys = [];          // いまの件で残した写真の、粗い絵（全部）
  let keyFrame = null, keyAt = 0, prevTick = null, path = 0; // path: 前に残してから、1コマごとの動きを足したもの（向きつき）
  let lastText = null;

  const cover = () => ({ complete: false, first: 'out', last: 'out', joints: [], order: null, problem: cur && cur.shots.length ? 'unchecked' : 'more', text: cur && cur.shots.length ? `${cur.shots.length}枚撮りました` : SWEEP_TEXT.place });
  const resetLook = () => { seenSince = null; keys = []; keyFrame = null; prevTick = null; path = 0; tries = 0; fails = 0; lastWhy = null; nextAt = 0; };
  const kindOf = (band, k) => (band && band.found ? band[k] : 'out');

  function finish(bag, { now = 0, reasons = [], endByHand = false, complete = false } = {}) {
    seq += 1;
    const n = cur.shots.length;
    const c = { ...cover(), complete, endedBy: endByHand ? 'hand' : 'auto', text: complete ? '全体が撮れました' : `${n}枚撮りました` };
    if (complete) { c.first = 'seen'; c.last = 'seen'; c.problem = null; }
    const r = { seq, bag, shots: cur.shots.map(({ forJoint, ...m }) => m), cover: c, endByHand, reasons, byHand: endByHand || cur.shots.some((s) => s.okByHand), startedAt: cur.startedAt, finishedAt: now };
    receipts.push(r);
    prevDone = bag === 'done' ? cur.shots[n - 1].forJoint : null;
    cur = null; phase = 'cooldown'; goneSince = null; skipSame = false; resetLook();
    lastText = { code: bag, text: SWEEP_TEXT[bag], tone: BAG_TONE[bag] };
    return r;
  }
  const push = (shot, extra) => {
    cur.shots.push({ topKind: kindOf(shot.band, 'topKind'), bottomKind: kindOf(shot.band, 'bottomKind'), joint: null, joinedByHand: false, okByHand: false, verdict: shot.judge.verdict, reasons: shot.judge.reasons, forJoint: shot.forJoint, sweep: true, ...extra });
    return cur.shots.length - 1;
  };
  const answer = (outcome, code, tone, text, more = {}) => ({ outcome, keep: false, pending: false, tone, code, text, reasons: [], suggest: [], cover: cover(), ...more });

  /** 1枚目にしてよい絵か（レシートらしく、字の行が並んでいるか） */
  const receiptLike = (shot) => {
    const small = shot.quality.lines.filter((l) => l.y1 - l.y0 + 1 <= shot.rect.w * o.FIRST_LINE_H);
    return small.length >= o.FIRST_LINES;
  };
  /** 前に残したどれかと、同じ所か */
  const have = (tick) => keys.some((k) => { const m = frameShift(k, tick, 0.1); return m.match >= o.HAVE_MATCH && Math.abs(m.shift) <= o.HAVE_SHIFT; });

  /** 撮った1コマを、残すか決める */
  function take(shot, info = {}) {
    const now = info.now ?? 0;
    if (phase === 'cooldown') {
      if (!info.byHand) return answer('ignored', 'next', 'warn', SWEEP_TEXT.next);
      phase = 'idle'; skipSame = true;
    }
    if (!cur) cur = { shots: [], startedAt: now };
    lastTryAt = now;
    const q = shot.quality, reasons = shot.judge.reasons;
    const smear = smearOf(q);
    const bad = shot.fallback ? ['no_paper'] : reasons.filter((r) => FATAL.includes(r));
    if (!bad.length && smear > o.SMEAR_MAX) bad.push('blur');
    if (!bad.length && !cur.shots.length && !info.byHand && !receiptLike(shot)) bad.push('no_text');
    if (bad.length && !info.byHand) {
      fails += 1; lastWhy = bad[0]; nextAt = now + o.RETRY_MS;
      const text = fails >= o.STUCK ? REASON_TEXT[bad[0]] || bad[0] : (cur.shots.length ? SWEEP_TEXT.sweep : SWEEP_TEXT.hold);
      return answer('retry', 'retry', fails >= o.STUCK ? 'warn' : 'info', text, { reasons: bad, quiet: true });
    }
    fails = 0; lastWhy = null;
    const b = shot.band;
    const around = info.frame && b.found ? textAround(info.frame, b, o) : { above: 0, below: 0 };
    const whole = !bad.length && shot.judge.verdict === 'ok' && b.topKind === 'seen' && b.bottomKind === 'seen'
      && around.above < o.BEYOND_ROWS && around.below < o.BEYOND_ROWS && q.lineH <= shot.rect.w * o.LINE_MAX;
    if (whole && !cur.shots.length && prevDone && !skipSame && samePaper(prevDone, shot.forJoint)) {
      cur = null; phase = 'cooldown'; goneSince = null;
      lastText = { code: 'same_again', text: SWEEP_TEXT.same_again, tone: 'warn' };
      return answer('same_again', 'same_again', 'warn', SWEEP_TEXT.same_again, { suggest: ['shoot'], quiet: false });
    }
    const shotIndex = push(shot, { sweep: !whole, okByHand: !!info.byHand && bad.length > 0 });
    keyFrame = info.frame ? coarse(info.frame) : null;
    keyAt = now; path = 0; prevTick = keyFrame;
    if (keyFrame) keys.push(keyFrame);
    nextAt = now + o.GAP_MS;
    if (whole) {
      const receipt = finish('done', { now, complete: true });
      return answer('finished', 'done', 'good', SWEEP_TEXT.done, { keep: true, shotIndex, receipt, cover: receipt.cover, whole: true });
    }
    phase = 'shooting';
    lastText = { code: 'sweep', text: `${cur.shots.length}枚${SWEEP_TEXT.sweep}`, tone: 'good' };
    return answer('accepted', 'sweep', 'good', lastText.text, { keep: true, shotIndex, reasons, whole: false });
  }

  /** この件を終わりにする（紙がどいた auto・手のボタン） */
  function endHere(info = {}) {
    if (!cur || !cur.shots.length) return null;
    const receipt = finish('wait', { now: info.now ?? 0, endByHand: !info.auto });
    if (info.auto) { phase = 'idle'; lastText = null; } // 紙は、もうどいている。すぐ、次のレシートを受け付ける
    return answer('finished', 'wait', 'good', `${receipt.cover.text}。${SWEEP_TEXT.wait}`, { receipt, cover: receipt.cover, next: null });
  }
  function toManual(info = {}) {
    if (phase === 'cooldown') { if (!info.shot) return null; phase = 'idle'; }
    if (!cur) cur = { shots: [], startedAt: info.now ?? 0 };
    const shotIndex = info.shot ? push(info.shot, {}) : null;
    if (!cur.shots.length) { cur = null; return null; }
    const receipt = finish('manual', { now: info.now ?? 0, reasons: ['by_hand'] });
    return answer('finished', 'manual', 'bad', SWEEP_TEXT.manual, { keep: shotIndex != null, shotIndex, reasons: ['by_hand'], receipt, cover: receipt.cover, whole: false });
  }
  function discard() {
    const n = cur ? cur.shots.length : 0;
    cur = null; phase = 'idle'; lastText = null; resetLook();
    return { dropped: n };
  }
  /** いまの件から、1枚を外す（見て、消した）。その場所の絵は覚えたままにして、同じ物を、すぐまた撮らない */
  function dropShot(i) {
    if (!cur || !cur.shots[i]) return;
    cur.shots.splice(i, 1);
    if (cur.shots.length) lastText = { code: 'sweep', text: `${cur.shots.length}枚${SWEEP_TEXT.sweep}`, tone: 'good' };
    else { cur = null; phase = 'idle'; lastText = null; resetLook(); }
  }
  function undoLast() {
    const r = receipts.pop() || null;
    if (r) seq -= 1;
    prevDone = null; cur = null; phase = 'idle'; lastText = null; goneSince = null; resetLook();
    return r;
  }

  /** かざしている間。shoot＝いま撮る／finish＝紙がどいたので、この件を終わりにする */
  function look(frame, now = 0) {
    const band = detectBand(frame.rgba, frame.w, frame.h);
    // 紙の形が分からないコマ（近づきすぎ など）で、途中の件を終わらせない。まんなかに字が写っていれば、まだ、かざしている
    const mid = { left: { a: 0, b: frame.w * 0.25 }, right: { a: 0, b: frame.w * 0.75 }, yTop: Math.round(frame.h * 0.2), yBottom: Math.round(frame.h * 0.8), widthPx: frame.w * 0.5 };
    const some = (band.found && textAround(frame, band, o).frac >= o.TEXT_MIN) || (!!cur && cur.shots.length > 0 && textAround(frame, mid, o).frac >= o.CENTER_MIN);
    const ink = some ? inkArea(frame, o) : 0;
    const here = some && ink >= (cur && cur.shots.length ? o.INK_HERE : o.INK_FIRST);
    if (here) { goneSince = null; goneTicks = 0; if (seenSince == null) seenSince = now; } else { goneTicks += 1; if (goneSince == null) goneSince = now; }
    const gone = !here && now - goneSince >= o.GONE_MS;
    const out = (shoot, code, tone = 'info', text = null, more = {}) => ({ shoot, finish: false, band, still: false, guide: { code, text: text || SWEEP_TEXT[code] || code, tone }, phase, here, ink, motion: null, ...more });
    if (phase === 'cooldown') {
      // 1件おわったあと：紙がどくのを待つ
      if (here || now - goneSince < o.REARM_MS) return out(false, lastText.code, lastText.tone, `${lastText.text}。${SWEEP_TEXT.next}`);
      phase = 'idle'; lastText = null; resetLook();
    }
    const n = cur ? cur.shots.length : 0;
    if (gone) {
      if (n) return out(false, 'sweep', 'good', null, { finish: true });
      cur = null; lastText = null; resetLook();
      return out(false, 'place');
    }
    const rest = () => (fails >= o.STUCK ? out(false, lastWhy, 'warn', REASON_TEXT[lastWhy]) : n ? out(false, lastText.code, lastText.tone, lastText.text) : out(false, here ? 'hold' : 'place'));
    // 1コマごとの動きを足していく（となりのコマどうしは、少ししか動いていないので、取りちがえにくい）
    let tick = null, rest0 = false;
    if (n) {
      tick = coarse(frame);
      const d = frameShift(prevTick, tick, 0.2);
      rest0 = d.match >= o.MATCH_MIN && Math.abs(d.shift) <= o.REST_SPEED;
      path += d.match >= o.MATCH_MIN ? d.shift : o.STEP / 2;
      prevTick = tick;
    }
    if (!here || !band.found || now < nextAt) return rest();
    const wholeLike = band.found && band.topKind === 'seen' && band.bottomKind === 'seen' && !band.sideClipped;
    if (!n) {
      return now - seenSince >= o.FIRST_MS ? out(true, 'hold') : rest();
    }
    if (n >= o.MAX_SHOTS) return out(false, 'full', 'warn');
    if (wholeLike && tries < o.WHOLE_TRIES && now - lastTryAt >= o.WHOLE_TRY_MS) {
      const a = textAround(frame, band, o);
      if (a.above < o.BEYOND_ROWS && a.below < o.BEYOND_ROWS) { tries += 1; return out(true, 'sweep', 'good', lastText.text); }
    }
    const m = frameShift(keyFrame, tick);
    if (m.match < o.MATCH_MIN || Math.abs(m.shift) >= o.STEP || Math.abs(path) >= o.STEP || (rest0 && Math.max(Math.abs(path), Math.abs(m.shift)) >= o.REST_MOVE) || (now - keyAt >= o.SURE_MS && m.match0 < o.SURE_MATCH)) {
      if (have(tick)) { keyFrame = tick; keyAt = now; path = 0; return rest(); }
      return { ...out(true, 'sweep', 'good', lastText.text), motion: { known: m.match >= o.MATCH_MIN, shift: 0, shiftFrac: m.shift, resid: 1 - m.match, resid0: null, corners: 0 } };
    }
    return rest();
  }

  return {
    look, take, endHere, toManual, discard, undoLast, dropShot,
    confirm: () => null,
    get attempt() { return 0; }, // 「もう一度」が続いても、目視の袋へは送らない（送るのは、手のボタンだけ）
    get phase() { return phase; },
    get pending() { return null; },
    /** 撮った件があって、紙は、もう見えていない（「終わる」を押したとき、聞かずに残してよい） */
    get paperGone() { return !!cur && cur.shots.length > 0 && goneTicks >= 2; },
    get cover() { return cover(); },
    get shotsInProgress() { return cur ? cur.shots.length : 0; },
    get receipts() { return receipts; },
    counts() { const c = { done: 0, wait: 0, manual: 0, total: receipts.length }; for (const r of receipts) c[r.bag] += 1; return c; },
    maxRetry: judgeT.MAX_RETRY,
  };
}
