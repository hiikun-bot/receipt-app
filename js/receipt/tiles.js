// AIに渡す画像の大きさを決める。画面なしで動く。
//
// Claude は、大きすぎる画像を自動で縮めてから読む（公式の資料: vision-coordinates）。
//   いまの世代（Claude 4.7 以降）: 長い辺 2576px まで・「28px のます目」で 4784 ます まで（面積で約375万画素）
//   それより前の世代            : 長い辺 1568px まで・1568 ます まで
// 細長いレシートを1枚で渡すと、長い辺に合わせて縮められ、字が小さくなる。
// → 長い帯は、行と行のあいだの白い所で切り分けて、何枚かにして渡す。
//
// もうひとつ手前にも上限がある。Claude Code の Read ツール（手元の claude コマンド・クラウドの routine が画像を開く道具）は、
// 画像を開くときに、長い辺を 2000px までに縮め、JPEG に作り直してから AI に渡す（2026-12-27 に 2.1.259 で実測）。
//   長い辺 2000px 以内・約 500KB 以内の JPEG … 手を加えずに、そのまま渡る（495KB は通り、524KB は作り直された）
//   それより大きい・PNG                      … 縮める／JPEG に作り直す（画質はこちらで選べない）
// → Read ツールを通す道では、こちらで 2000px・READER_MAX_BYTES 以内の JPEG にしてから渡す（tier 'reader'）。

export const MODEL_TIERS = {
  high: { maxEdge: 2576, maxTokens: 4784 },
  standard: { maxEdge: 1568, maxTokens: 1568 },
  reader: { preEdge: 2000, maxEdge: 2576, maxTokens: 4784 },
};

/** Read ツールが「そのまま渡す」JPEG の大きさの目安（バイト）。実測の境目は約 500KB。余裕を見て 450KB */
export const READER_MAX_BYTES = 450 * 1024;

/** Python の round()（ちょうど半分のときは、偶数のほうへ） */
function pyRound(x) {
  const f = Math.floor(x), d = x - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

/**
 * AIが実際に見る大きさ（この大きさより大きい画像は、ここまで縮められる）。
 * @returns {{ w: number, h: number, tokens: number, scale: number }}  scale は、元の画像に対する縮み方（1 なら縮まない）
 */
export function fitForModel(width, height, tier = 'high') {
  const { preEdge, maxEdge, maxTokens } = typeof tier === 'string' ? MODEL_TIERS[tier] : tier;
  if (preEdge && Math.max(width, height) > preEdge) {
    // 先に、画像を開く道具の上限（長い辺）に合わせる。そのあとで、AIの側の上限も見る
    const k = preEdge / Math.max(width, height);
    const w = Math.min(preEdge, Math.max(1, Math.round(width * k))), h = Math.min(preEdge, Math.max(1, Math.round(height * k)));
    const r = fitForModel(w, h, { maxEdge, maxTokens });
    return { w: r.w, h: r.h, tokens: r.tokens, scale: Math.max(r.w, r.h) / Math.max(width, height) };
  }
  const tok = (w, h) => Math.ceil(w / 28) * Math.ceil(h / 28);
  const fits = (w, h) => Math.ceil(w / 28) * 28 <= maxEdge && Math.ceil(h / 28) * 28 <= maxEdge && tok(w, h) <= maxTokens;
  if (fits(width, height)) return { w: width, h: height, tokens: tok(width, height), scale: 1 };
  if (height > width) {
    const r = fitForModel(height, width, tier);
    return { w: r.h, h: r.w, tokens: r.tokens, scale: r.scale };
  }
  const aspect = width / height;
  let lo = 1, hi = width; // lo はいつも入る・hi は入らない
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (fits(mid, Math.max(pyRound(mid / aspect), 1))) lo = mid; else hi = mid;
  }
  const h = Math.max(pyRound(lo / aspect), 1);
  return { w: lo, h, tokens: tok(lo, h), scale: lo / width };
}

/**
 * 長い帯を、何枚かに切り分ける。切る場所は、行と行のあいだの白い所。
 * @param {Array<{y0:number,y1:number}>} lines 文字の行（profile.js の findLines）
 * @param {number} w 帯の幅
 * @param {number} h 帯の高さ
 * @param {{ maxAspect?: number, overlapLines?: number }} opts
 *   maxAspect    … 1枚の「たて÷よこ」の上限（これより長い帯は切り分ける）
 *   overlapLines … 前の1枚の最後の何行を、次の1枚の頭にも入れるか（0 なら、だぶらない）
 * @returns {Array<{ y0: number, y1: number, cutInText: boolean }>}  y1 は含まない
 */
export function splitTiles(lines, w, h, opts = {}) {
  const maxAspect = opts.maxAspect || 3;
  const overlapLines = opts.overlapLines || 0;
  const maxH = Math.max(8, Math.round(w * maxAspect));
  if (h <= maxH) return [{ y0: 0, y1: h, cutInText: false }];
  const n = Math.ceil(h / maxH);
  // 切れる場所: 行と行のあいだの、白い所のまんなか
  const gaps = [];
  for (let i = 1; i < lines.length; i++) if (lines[i].y0 - lines[i - 1].y1 >= 2) gaps.push({ y: Math.round((lines[i - 1].y1 + lines[i].y0 + 1) / 2), line: i });
  const cuts = [];
  for (let k = 1; k < n; k++) {
    const want = (h * k) / n;
    let best = null;
    for (const g of gaps) if (!best || Math.abs(g.y - want) < Math.abs(best.y - want)) best = g;
    // 近くに白い所がなければ、そのまま切る（字の途中になる）
    if (best && Math.abs(best.y - want) <= maxH * 0.25) cuts.push({ y: best.y, line: best.line, inText: false });
    else cuts.push({ y: Math.round(want), line: -1, inText: true });
  }
  const tiles = [];
  let start = 0;
  for (let k = 0; k <= cuts.length; k++) {
    const end = k < cuts.length ? cuts[k].y : h;
    if (end - start >= 4) tiles.push({ y0: start, y1: end, cutInText: k < cuts.length ? cuts[k].inText : false });
    if (k < cuts.length) {
      start = cuts[k].y;
      if (overlapLines > 0 && cuts[k].line >= 0) {
        // だぶらせる行の頭の、ひとつ前の白い所まで戻る
        const li = Math.max(0, cuts[k].line - overlapLines);
        start = li === 0 ? 0 : Math.round((lines[li - 1].y1 + lines[li].y0 + 1) / 2);
      }
    }
  }
  return tiles;
}

/** 帯（グレー）から、たての一部を切り出す */
export function cropRows(img, y0, y1) {
  const a = Math.max(0, Math.round(y0)), b = Math.min(img.h, Math.round(y1));
  return { g: img.g.slice(a * img.w, b * img.w), w: img.w, h: b - a };
}
