// 撮った1コマを、その場で処理する。アプリ・実験の道具・テストが、同じ道を通るようにまとめたもの。
//   帯をさがす → まっすぐに直す（折れ・反りで曲がった紙は、幅そろえも）→ 影とむらを取る → 数字を出す → その場の判定 → 字を控えめに濃くする
// 画面なしで動く（入力はバイトの並びと幅・高さ）。文字は読まない。

import { detectBand, bandQuad, bandWarp } from './band.js';
import { rectifyGray, scaleQuad, scaleWarp, outputHeight, homography } from './rectify.js';
import { flattenPaper, boostInk } from './clean.js';
import { measureQuality, judgePhoto } from './quality.js';
import { resizeGray } from './joint.js';

export const PIPELINE_DEFAULTS = {
  JOINT_W: 640,    // つなぎ目の判定に使う写しの幅（px）。これより細い帯は、そのまま使う
  MIN_STRIP_W: 64, // まっすぐに直した帯の、幅の下限（px）
  REGION_PAD: 4,   // 読み出す範囲の、四すみのまわりの余白（px）
  REGION_MAX: 0.9, // 読み出す範囲がコマのこの割合を超えるなら、コマ全体を読む（切り抜く得が無い）
};

/** RGBA をグレーにする */
export function rgbaToGray(img) {
  const g = new Uint8Array(img.w * img.h);
  for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = (img.rgba[p] * 77 + img.rgba[p + 1] * 150 + img.rgba[p + 2] * 29) >> 8;
  return { g, w: img.w, h: img.h };
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * 帯を、元のコマのどこから・どの幅で切り出すか（帯が無い・形が取れないときは null）。
 * warp は、幅そろえの数字（折れ・反りで曲がった紙のとき。まっすぐな紙は null）
 */
export function rectPlan(band, lookW, fullW, opts = {}) {
  const o = { ...PIPELINE_DEFAULTS, ...opts };
  if (!band || !band.found) return null;
  const quad = bandQuad(band);
  if (!quad) return null;
  const k = fullW / lookW;
  const warp = bandWarp(band);
  return { quad: k === 1 ? quad : scaleQuad(quad, k), outW: Math.max(o.MIN_STRIP_W, Math.round(band.widthPx * k)), warp: warp && k !== 1 ? scaleWarp(warp, k) : warp };
}

/**
 * 撮る1コマの「読み出す範囲」を決める（元のコマの座標）。
 * 紙のまわりだけを読み出せば、読み出しが速くなり、使うメモリも減る（処理の結果は、コマ全体を読んだときと同じ）。
 * コマ全体が要るとき（帯が見つからない・切り抜く得が無い）は null を返す。
 * @param {object} band 小さな写しで見つけた帯（detectBand の結果）
 * @param {number} lookW 小さな写しの幅
 * @returns {{ x: number, y: number, w: number, h: number }|null}
 */
export function shotRegion(band, lookW, fullW, fullH, opts = {}) {
  const o = { ...PIPELINE_DEFAULTS, ...opts };
  const plan = rectPlan(band, lookW, fullW, o);
  if (!plan) return null;
  // processShot が帯を切り出せることを、同じ計算で確かめておく（切り出せないと、コマ全体が要る）
  const outH = outputHeight(plan.quad, plan.outW);
  if (!homography([[0, 0], [plan.outW, 0], [plan.outW, outH], [0, outH]], plan.quad)) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [qx, qy] of plan.quad) { if (qx < x0) x0 = qx; if (qx > x1) x1 = qx; if (qy < y0) y0 = qy; if (qy > y1) y1 = qy; }
  if (plan.warp) { x0 -= plan.warp.padL; x1 += plan.warp.padR; } // 幅そろえ: 曲線が外へふくらむ分も、読み出す
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  x0 = Math.max(0, Math.floor(x0) - o.REGION_PAD); y0 = Math.max(0, Math.floor(y0) - o.REGION_PAD);
  x1 = Math.min(fullW - 1, Math.ceil(x1) + o.REGION_PAD); y1 = Math.min(fullH - 1, Math.ceil(y1) + o.REGION_PAD);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  if (w < 2 || h < 2 || w * h > fullW * fullH * o.REGION_MAX) return null;
  return { x: x0, y: y0, w, h };
}

/**
 * @param {{
 *   full: { rgba: Uint8ClampedArray|Uint8Array, w: number, h: number, src?: {x:number,y:number,w:number,h:number}|null }, // 保存する大きさのコマ。
 *                         // src があるときは、rgba は「コマ（w×h）の一部」。shotRegion で決めた範囲だけを読み出したもの
 *   small?: { rgba: Uint8ClampedArray|Uint8Array, w: number, h: number }|null, // 帯をさがす用の小さな写し（長い辺 640px ほど）。無ければ full でさがす
 *   band?: object|null,   // small（無ければ full）で、もう見つけてある帯。渡せば、さがし直さない
 *   attempt?: number,     // この紙で「もう一度」になった回数（決まった回数つづくと「目視の袋へ」になる）
 *   thresholds?: object,  // その場の判定の合格ライン（JUDGE_DEFAULTS を上書きする分だけ）
 *   boost?: boolean,      // 字を濃くした絵（読む用）も作るか
 * }} input
 * @returns {{
 *   band: object,              // 見つけた帯（small の座標）
 *   fallback: boolean,         // 帯が見つからず、コマ全体をそのまま使った
 *   rect: { g: Uint8Array, w: number, h: number },  // まっすぐに直しただけ（補正前）
 *   flat: { g: Uint8Array, w: number, h: number },  // 影とむらを取ったもの
 *   clean: { g: Uint8Array, w: number, h: number }|null, boost: number|null, // 字を控えめに濃くしたもの（読む用）と、濃くした倍率
 *   quality: object,           // 数字（measureQuality）
 *   judge: { verdict: 'ok'|'retry'|'manual', reasons: string[], texts: string[] },
 *   forJoint: { g: Uint8Array, w: number, h: number }, // つなぎ目の判定用（flat を幅 JOINT_W にそろえたもの）
 *   ms: { band: number, rectify: number, quality: number, boost: number, total: number },
 * }}
 */
export function processShot({ full, small = null, band: bandIn = null, attempt = 0, thresholds = {}, boost = true, opts = {} }) {
  const o = { ...PIPELINE_DEFAULTS, ...opts };
  const t0 = now();
  const src = full.src || null;
  if (src && !small) throw new Error('コマの一部だけを渡すときは、小さな写しも渡してください');
  const look = small || full;
  const band = bandIn || detectBand(look.rgba, look.w, look.h);
  const t1 = now();
  let rect = null, fallback = false;
  const plan = rectPlan(band, look.w, full.w, o);
  if (plan) rect = rectifyGray(full.rgba, full.w, full.h, plan.quad, plan.outW, src, plan.warp);
  // 帯が見つからない → コマをそのまま使う（一部だけを渡されていたら、その一部を使う。shotRegion を通していれば、ここには来ない）
  if (!rect) { rect = rgbaToGray(src ? { rgba: full.rgba, w: src.w, h: src.h } : full); fallback = true; }
  const t2 = now();
  const flatRes = flattenPaper(rect.g, rect.w, rect.h);
  const flat = { g: flatRes.g, w: rect.w, h: rect.h };
  const quality = measureQuality(rect.g, flat.g, rect.w, rect.h);
  const judge = judgePhoto({ band, quality: fallback ? null : quality, attempt }, thresholds);
  const t3 = now();
  let clean = null, boostK = null;
  if (boost) {
    const b = boostInk(flat.g, rect.w, rect.h);
    clean = { g: b.g, w: rect.w, h: rect.h };
    boostK = b.boost;
  }
  const t4 = now();
  const forJoint = rect.w > o.JOINT_W ? resizeGray(flat, o.JOINT_W) : flat;
  return {
    band, fallback, rect, flat, clean, boost: boostK, quality, judge, forJoint,
    ms: { band: Math.round(t1 - t0), rectify: Math.round(t2 - t1), quality: Math.round(t3 - t2), boost: Math.round(t4 - t3), total: Math.round(now() - t0) },
  };
}
