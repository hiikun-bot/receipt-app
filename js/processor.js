// 撮った1コマを処理する係。ふだんは Worker（別の所）に頼む。Worker が使えないときは、自分の所で処理する。
//
// Worker は、答えを2回に分けて返す（shot-worker.js）。
//   1回目 … 判定と紙の絵。process() の答えになる。
//   2回目 … 保存する紙の絵（補正前・補正後）の JPEG。jpegsOf(shot) で受け取る。
//           画面の側が「どの袋か」を決めている間に、Worker が作っておく（待ち時間を重ねて、合図までを短くする）。

const READY_WAIT_MS = 4000;
// Worker が作る JPEG を待つ上限。過ぎたら、その1枚は、画面の側で作る。
// Worker が1回も作れていないとき・2回つづけて間に合わないときは、次からは Worker に頼まない
// （JPEG 作りが返ってこない端末で、1枚ごとに待たされないようにする。ふだんは、4K の紙の絵で 0.1秒もかからない）
const JPEG_WAIT_MS = 2500;

/**
 * @param {{ jpegQuality?: number|null, verifyJpeg?: Function|null }} opts
 *   jpegQuality を渡すと、Worker に、保存する紙の絵の JPEG も作らせる。
 *   verifyJpeg(JPEG, 元の絵) を渡すと、Worker が作った JPEG の中身を、最初の1回だけ確かめる
 *   （true＝合っている／false＝合っていない／null＝分からない。合っていなければ、Worker に頼むのをやめて、画面の側で作る）
 */
export function createProcessor({ jpegQuality = null, verifyJpeg = null } = {}) {
  let worker = null, usable = false, settled = false, seq = 0, direct = null;
  let jpegOff = false; // Worker では JPEG を作れない、と分かった
  let jpegSeen = false; // Worker が JPEG を作れた、と分かった
  let jpegLate = 0;     // Worker の JPEG が、つづけて間に合わなかった回数
  let jpegWhy = null;   // Worker に JPEG を頼むのをやめた理由（やめていなければ null）
  let jpegChecked = typeof verifyJpeg !== 'function'; // Worker が作った JPEG の中身を、もう確かめた（確かめる道具が無ければ、確かめない）
  const waiting = new Map();   // 番号 → { resolve, reject, jpegResolve, jpegPromise, late }
  const jpegs = new WeakMap(); // process() の答え → その番号の控え（JPEG を待つ約束が入っている）

  /** Worker に JPEG を頼むのをやめる。いま待っている分も、待たせない（画面の側で作ってもらう） */
  const giveUpJpeg = (why) => {
    jpegOff = true;
    if (!jpegWhy) jpegWhy = String(why);
    for (const w of waiting.values()) w.jpegResolve(null);
  };

  /** Worker が作った JPEG の中身を、最初の1回だけ、元の絵と見比べる */
  async function checkOnce(pre, shot) {
    if (!pre || jpegChecked) return pre;
    let ok = false;
    try { ok = await verifyJpeg(pre.rect, shot.rect); } catch (e) { ok = false; }
    if (ok === false) { giveUpJpeg('Worker が作った JPEG の中身が、元の絵と合いません'); return null; }
    if (ok === true) jpegChecked = true;
    return pre; // 分からない（絵が平らすぎる）ときは、今回は使い、次の絵で、もう一度確かめる
  }

  const failAll = (why) => {
    for (const w of waiting.values()) { w.jpegResolve(null); w.reject(new Error(why)); }
    waiting.clear();
  };

  const ready = new Promise((resolve) => {
    let timer = null;
    const done = (ok) => {
      clearTimeout(timer);
      usable = ok; settled = true;
      if (!ok && worker) { try { worker.terminate(); } catch (e) { /* 無視 */ } worker = null; }
      resolve(ok);
    };
    try {
      worker = new Worker(new URL('./shot-worker.js', import.meta.url), { type: 'module' });
    } catch (e) {
      done(false);
      return;
    }
    timer = setTimeout(() => done(false), READY_WAIT_MS);
    worker.onmessage = (e) => {
      const m = e.data || {};
      if (m.ready) { done(true); return; }
      const w = waiting.get(m.id);
      if (!w) return;
      if (!('ok' in m)) {
        // 2回目（JPEG）
        waiting.delete(m.id);
        if (m.jpeg) { jpegSeen = true; if (!w.late) jpegLate = 0; } else giveUpJpeg(m.error || 'Worker が JPEG を作れませんでした');
        w.jpegResolve(m.jpeg || null);
        return;
      }
      if (!m.ok) {
        waiting.delete(m.id);
        w.jpegResolve(null);
        w.reject(new Error(m.error || '処理に失敗しました'));
        return;
      }
      if (m.jpegComing) jpegs.set(m.result, w); // 2回目を待つ（番号は、まだ消さない）
      else { waiting.delete(m.id); w.jpegResolve(null); }
      w.resolve(m.result);
    };
    worker.onerror = (e) => {
      if (e && e.preventDefault) e.preventDefault();
      failAll('処理の係が止まりました');
      done(false);
    };
  });

  /** Worker に頼む。頼むのは、この関数を呼んだ「その場」（呼んだ側が次に重い仕事を始めても、Worker はもう動いている） */
  const post = (input, always = false) => new Promise((resolve, reject) => {
    const id = ++seq;
    let jpegResolve = null;
    const jpegPromise = new Promise((r) => { jpegResolve = r; });
    waiting.set(id, { resolve, reject, jpegResolve, jpegPromise, late: false });
    try {
      const jpeg = jpegQuality != null && !jpegOff ? { quality: jpegQuality, always } : null; // always: 「もう一度」のコマでも作る（準備運動のとき）
      worker.postMessage({ id, input, jpeg }, [input.full.rgba.buffer]);
    } catch (e) {
      waiting.delete(id);
      jpegResolve(null);
      reject(e);
    }
  });

  async function runDirect(input) {
    if (!direct) direct = (await import('./receipt/pipeline.js')).processShot;
    const r = direct(input);
    return { band: r.band, fallback: r.fallback, rect: r.rect, clean: r.clean, boost: r.boost, quality: r.quality, judge: r.judge, forJoint: r.forJoint, ms: r.ms };
  }

  /**
   * @param {{ full: {rgba:Uint8ClampedArray,w:number,h:number,src?:object|null}, small: {rgba:Uint8ClampedArray,w:number,h:number}, band?: object|null, attempt?: number, thresholds?: object }} input
   *   full の中身は、Worker へ渡したあとは使えなくなる（写さずに渡すため）
   * @returns {Promise<object>} processShot の結果（flat を除く）
   */
  function process(input, always = false) {
    if (!settled) return ready.then(() => process(input, always));
    if (usable && worker) return post(input, always);
    return runDirect(input);
  }

  return {
    /** Worker が使えるか（使えなければ false。それでも process は動く） */
    ready,
    get mode() { return usable ? 'worker' : 'direct'; },
    /** 保存する紙の絵の JPEG を、どこで作っているか（'worker'＝Worker／'main'＝画面の側／null＝まだ分からない） */
    get jpegMode() { return jpegSeen && !jpegOff ? 'worker' : (jpegOff || !usable || jpegQuality == null ? 'main' : null); },
    process: (input) => process(input),
    /**
     * process() の答えの、紙の絵の JPEG（Worker が作ったもの）。
     * @returns {Promise<{ rect: ArrayBuffer, clean: ArrayBuffer|null, ms: number }|null>} 無ければ・間に合わなければ null（画面の側で作る）
     */
    jpegsOf(shot) {
      const w = shot && jpegs.get(shot);
      if (!w) return Promise.resolve(null);
      let timer = null;
      const late = new Promise((r) => {
        timer = setTimeout(() => {
          // 間に合わなかった。この1枚は、画面の側で作る
          w.late = true;
          jpegLate += 1;
          if (!jpegSeen || jpegLate >= 2) giveUpJpeg(`時間切れ（${JPEG_WAIT_MS}ms）`);
          r(null);
        }, JPEG_WAIT_MS);
      });
      return Promise.race([w.jpegPromise, late]).finally(() => clearTimeout(timer)).then((pre) => checkOnce(pre, shot));
    },
    /** Worker に JPEG を頼むのをやめた理由（やめていなければ null）。試し撮りの記録に残す */
    get jpegWhy() { return jpegWhy; },
    /** Worker が作った JPEG の中身を、元の絵と見比べて、合っていた（まだ見比べていなければ false） */
    get jpegVerified() { return typeof verifyJpeg === 'function' && jpegChecked; },
    /**
     * 最初の1枚が遅くならないように、小さな絵で1回動かしておく（プログラムの読み込みと、下ごしらえを済ませる）。
     * @param {{rgba:Uint8ClampedArray,w:number,h:number}} small かざしている間の小さな写し
     */
    async warm(small) {
      try {
        if (!(await ready)) return;
        const shot = await process({ full: { rgba: new Uint8ClampedArray(small.rgba), w: small.w, h: small.h }, small: { rgba: small.rgba, w: small.w, h: small.h }, attempt: 0 }, true);
        await this.jpegsOf(shot);
      } catch (e) { /* 準備運動なので、失敗しても困らない */ }
    },
    close() {
      failAll('画面を閉じました');
      if (worker) { try { worker.terminate(); } catch (e) { /* 無視 */ } worker = null; }
      usable = false;
    },
  };
}
