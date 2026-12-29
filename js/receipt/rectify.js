// 見つけた帯（bandQuad の四すみ）を、まっすぐな長方形の画像に直す（傾きと、斜めから見たゆがみを取る）。
// 画面なしで動く。
// 折れ・反りで曲がった紙は、「幅そろえ」で、行ごとに同じ幅へ引きのばす（warp を渡したとき。band.js の bandWarp が作る）。
// 幅そろえが直すのは、横のずれと幅だけ。たての縮み・行の傾きは、直さない。

/** 8元の連立方程式を解く（ガウスの消去法） */
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

/** from の4点を to の4点へ写す変換（3×3 を9個の数で） */
export function homography(from, to) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i], [u, v] = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const s = solve(A, b);
  return s ? [...s, 1] : null;
}

const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const HALF_BELOW = 0.49999999999999994; // 0.5 のすぐ下の数（これに 0.5 を足すと、1 に丸まる）

/** 出力の大きさ（幅 outW に対する高さ）を、四すみの辺の長さから決める */
export function outputHeight(quad, outW) {
  const [tl, tr, br, bl] = quad;
  const wAvg = (dist(tl, tr) + dist(bl, br)) / 2;
  const hAvg = (dist(tl, bl) + dist(tr, br)) / 2;
  return Math.max(1, Math.round((outW * hAvg) / Math.max(1, wAvg)));
}

/**
 * RGBA の画像から、四すみの中をグレーの長方形に切り出す。
 *
 * 速くするための工夫（結果は、1画素ずつ計算する素直なやり方と、まったく同じになる）
 *   ・先に、四すみを囲む範囲だけを「明るさ」に直しておく（77R+150G+29B を、割らずに整数のまま持つ）。
 *     切り出すときは、その4点を混ぜるだけで済む（色の計算を、同じ画素で何度もくり返さない）。
 *   ・行ごとに変わらない計算は、行の頭で1回だけ行う（足す順番は変えない）。
 *
 * src を渡すと、rgba が「元のコマの一部（切り抜き）」のときに使える。
 *   src = { x, y, w, h }  … rgba は、元のコマ（幅 sw・高さ sh）の (x, y) から w×h だけを切り抜いたもの
 *   quad は、元のコマの座標のまま渡す。切り抜きの外を指す画素は 0 になる（切り抜きは、四すみを囲んでいること）。
 *
 * warp を渡すと、幅そろえをする（折れ・反りで曲がった紙）。
 *   四すみの中の点 (X, Y) を拾う代わりに、行 i = (Y − y0) / dy のところの数字で、X' = off[i] + mul[i] × X を拾う
 *   （行と行のあいだは、前後の行の数字をまぜる。Y は変えない）。warp が null なら、何もしない（今までと、1画素も変わらない）。
 *   切り抜きを渡すときは、切り抜きが、左右に padL・padR だけ広い範囲を囲んでいること。
 *
 * @param {Uint8ClampedArray|Uint8Array} rgba 元の画像
 * @param {Array<[number,number]>} quad 左上・右上・右下・左下（元の画像の座標）
 * @param {{x:number,y:number,w:number,h:number}|null} src rgba が切り抜きのとき、その場所
 * @param {{y0:number,dy:number,off:Float64Array,mul:Float64Array,padL:number,padR:number}|null} warp 幅そろえの数字（元の画像の座標）
 * @returns {{ g: Uint8Array, w: number, h: number }|null}
 */
export function rectifyGray(rgba, sw, sh, quad, outW, src = null, warp = null) {
  const outH = outputHeight(quad, outW);
  const H = homography([[0, 0], [outW, 0], [outW, outH], [0, outH]], quad);
  if (!H) return null;
  const g = new Uint8Array(outW * outH);
  // rgba が持っている範囲（元のコマの座標）
  const cx = src ? src.x : 0, cy = src ? src.y : 0, cw = src ? src.w : sw, ch = src ? src.h : sh;
  // 四すみを囲む範囲（まわりに 2px の余白）。この中だけを、明るさに直す
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const [qx, qy] of quad) { if (qx < bx0) bx0 = qx; if (qx > bx1) bx1 = qx; if (qy < by0) by0 = qy; if (qy > by1) by1 = qy; }
  // 幅そろえをするときは、曲線が外へふくらむ分だけ、左右を広げる
  const wn = warp && warp.off.length >= 2 ? warp.off.length : 0;
  const wo = wn ? warp.off : null, wm = wn ? warp.mul : null;
  const wy0 = wn ? warp.y0 : 0, wInv = wn ? 1 / warp.dy : 0, wLast = wn - 1;
  if (wn) { bx0 -= warp.padL; bx1 += warp.padR; }
  bx0 = Math.max(cx, Math.floor(bx0) - 2); by0 = Math.max(cy, Math.floor(by0) - 2);
  bx1 = Math.min(cx + cw - 1, Math.ceil(bx1) + 2); by1 = Math.min(cy + ch - 1, Math.ceil(by1) + 2);
  const lw = bx1 - bx0 + 1, lh = by1 - by0 + 1;
  const any = lw >= 2 && lh >= 2; // 囲む範囲が、画像に重なっているか（重なっていなければ、下の「その場で計算する」道だけを通る）
  const lum = new Uint16Array(any ? lw * lh : 0); // 77R+150G+29B（最大 65280。256 で割る前の値）
  for (let y = 0; any && y < lh; y++) {
    let p = ((by0 + y - cy) * cw + (bx0 - cx)) * 4;
    const row = y * lw;
    for (let x = 0; x < lw; x++, p += 4) lum[row + x] = rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29;
  }
  // 画素を拾える範囲。元のコマのふち（sw-1・sh-1）と、明るさに直した範囲の、せまいほう
  const xLo = any ? Math.max(0, bx0) : 1, yLo = any ? Math.max(0, by0) : 1;
  const xHi = any ? Math.min(sw - 1, bx1) : 0, yHi = any ? Math.min(sh - 1, by1) : 0; // x0 < xHi・y0 < yHi のときだけ拾える
  const h0 = H[0], h1 = H[1], h2 = H[2], h3 = H[3], h4 = H[4], h5 = H[5], h6 = H[6], h7 = H[7];
  for (let v = 0; v < outH; v++) {
    const vc = v + 0.5;
    const a1 = h1 * vc, a4 = h4 * vc, a7 = h7 * vc;
    const o = v * outW;
    for (let u = 0; u < outW; u++) {
      const uc = u + 0.5;
      const d = h6 * uc + a7 + 1;
      let x = (h0 * uc + a1 + h2) / d - 0.5;
      const y = (h3 * uc + a4 + h5) / d - 0.5;
      if (wn) {
        // 幅そろえ: その行の曲線に合わせて、横へずらして引きのばす
        const wi = (y + 0.5 - wy0) * wInv;
        let i0 = Math.floor(wi), fi = wi - i0;
        if (i0 < 0) { i0 = 0; fi = 0; } else if (i0 >= wLast) { i0 = wLast - 1; fi = 1; }
        x = wo[i0] + (wo[i0 + 1] - wo[i0]) * fi + (wm[i0] + (wm[i0 + 1] - wm[i0]) * fi) * (x + 0.5) - 0.5;
      }
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const fx = x - x0, fy = y - y0;
      if (x0 < xLo || y0 < yLo || x0 >= xHi || y0 >= yHi) {
        // 明るさに直した範囲の外。ふつうは「画像の外」（0 のまま）。
        // 四すみがねじれた形（めったに無い）だと、画像の中なのに範囲の外を指すことがある。そのときは、その場で計算する
        if (x0 < 0 || y0 < 0 || x0 >= sw - 1 || y0 >= sh - 1) continue;
        if (x0 < cx || y0 < cy || x0 >= cx + cw - 1 || y0 >= cy + ch - 1) continue; // 切り抜きの外は、分からない（0）
        const k = ((y0 - cy) * cw + (x0 - cx)) * 4, k2 = k + cw * 4;
        const t = ((rgba[k] * 77 + rgba[k + 1] * 150 + rgba[k + 2] * 29) / 256) * (1 - fx) + ((rgba[k + 4] * 77 + rgba[k + 5] * 150 + rgba[k + 6] * 29) / 256) * fx;
        const b = ((rgba[k2] * 77 + rgba[k2 + 1] * 150 + rgba[k2 + 2] * 29) / 256) * (1 - fx) + ((rgba[k2 + 4] * 77 + rgba[k2 + 5] * 150 + rgba[k2 + 6] * 29) / 256) * fx;
        g[o + u] = Math.round(t * (1 - fy) + b * fy);
        continue;
      }
      const i = (y0 - by0) * lw + (x0 - bx0);
      // 256 で割るのは、2 のべき乗なので、あとでまとめて割っても同じ値になる
      const top = lum[i] * (1 - fx) + lum[i + 1] * fx;
      const bot = lum[i + lw] * (1 - fx) + lum[i + lw + 1] * fx;
      const z = (top * (1 - fy) + bot * fy) * 0.00390625;
      // 四捨五入。「0.5 を足して、小数を切り捨てる」（Uint8Array に入れると切り捨てになる）のほうが、Math.round よりずっと速い。
      // 2つの答えが違うのは、z が「0.5 のすぐ下の数」のときだけ（足すと 1 に丸まってしまう）。そのときだけ、Math.round と同じ 0 にする
      g[o + u] = z === HALF_BELOW ? 0 : z + 0.5;
    }
  }
  return { g, w: outW, h: outH };
}

/** 四すみを、別の大きさの画像の座標へ移す（小さな写しで見つけて、大きい画像で切り出すとき） */
export function scaleQuad(quad, k) {
  return quad.map(([x, y]) => [x * k, y * k]);
}

/** 幅そろえの数字を、別の大きさの画像の座標へ移す（scaleQuad と同じ倍率で） */
export function scaleWarp(warp, k) {
  if (!warp) return null;
  const off = new Float64Array(warp.off.length);
  for (let i = 0; i < off.length; i++) off[i] = warp.off[i] * k;
  return { y0: warp.y0 * k, dy: warp.dy * k, off, mul: warp.mul, padL: warp.padL * k, padR: warp.padR * k };
}
