// 撮ったあとの段取り。進行の係（receipt/session.js）の答えに合わせて、
//   写真を保存する ／ 手のボタンの答えが出るまで持っておく ／ 1件を閉じる（どの写真が、どの件のものかを書く）
// を行う。画面もカメラも使わない（保存の係 store は、外から渡す）。Node でもテストできる。
//
// 決まり
//   ・「OK」「待ち置き」「目視」の合図は、写真の保存が終わってから出す（袋に入れたのに写真が無い、を起こさない）。
//     だから、どの呼び出しも「保存が終わるまで待つ」作りにしてある。画面の側は、終わるまで次のコマを撮らない。
//   ・保存に失敗したら、その件は無かったことにする（進行の係も巻き戻す）。同じレシートを、すぐ撮り直せる。
//   ・受け入れなかった1コマ（もう一度・つながっていない など）は、試し撮りの記録として、数字だけ残す（store.addTrace）。

/** 帯の情報から、保存する分だけを取り出す（行ごとの細かい並びは、大きいので残さない） */
export function slimBand(band) {
  if (!band) return null;
  if (!band.found) return { found: false, why: band.why || null, sep: band.sep ?? null };
  const { rowsL, rowsR, curveL, curveR, ...rest } = band;
  return { ...rest, curved: !!(curveL && curveR) }; // curved: 折れ・反りで、ふちが曲がっていた（幅そろえをした）
}

/** その場の判定の数字から、保存する分だけを取り出す */
export function slimQuality(q) {
  if (!q) return null;
  return { ...q };
}

/**
 * @param {{
 *   session: object,   // receipt/session.js の createSession() で作った係
 *   store: {           // 保存の係（ブラウザでは store.js。テストでは作りもの）
 *     addPhoto(meta: object, cand: object): Promise<number>,   // 写真を1枚保存して、番号を返す
 *     closeReceipt(rec: object): Promise<number>,              // 1件を書いて、写真をその件に結ぶ。件の番号を返す
 *     addPhotoAndClose?(meta: object, cand: object, rec: object): Promise<{ photoId: number, receiptId: number }>,
 *                        // （あれば使う）写真を1枚保存して、その写真で終わる1件も、ひとまとまりで書く。
 *                        // rec.photoIds には、先に保存した写真の番号が入っている。途中で失敗したら、何も書かれないこと
 *     deletePhotos(ids: number[]): Promise<void>,
 *     addTrace(entry: object, cand?: object): Promise<void>,   // 試し撮りの記録
 *   },
 *   bundleId: number,  // 束
 *   firstSeq?: number, // この束の中で、次に付ける件の番号
 *   clock?: () => number, // 時刻（ms）。画面の側が look() に渡す時刻と、同じ時計を使うこと
 * }} deps
 *
 * cand（撮った1コマ）の形: { shot: processShot の結果, small: 帯をさがすのに使った小さな写し, … }
 * 「…」は保存の係が使う（JPEG にするための絵など）。この段取りは、中身を見ない。
 */
export function createFlow({ session, store, bundleId, firstSeq = 1, clock = () => Date.now() }) {
  let seq = firstSeq;
  let draft = [];  // いまの件（途中）で、もう保存した写真の番号（撮った順）
  let held = null; // 手のボタンの答えを待っている1コマ（まだ保存していない）

  /** 進行の係が保留をやめていたら（紙がどいた など）、こちらも手放す */
  const sync = () => { if (!session.pending) held = null; };

  const trace = (kind, data, cand = null) => store.addTrace({ bundleId, at: clock(), kind, data }, cand).catch(() => {}); // 記録は、失敗しても進行を止めない

  let lastIndex = -1; // いまの件で、最後に付けた写真の番号。途中の1枚を消しても、同じ番号（＝同じファイル名）を2度使わない
  function photoMeta(out, cand, info) {
    const s = cand.shot;
    lastIndex = draft.length ? Math.max(out.shotIndex, lastIndex + 1) : out.shotIndex;
    return {
      bundleId, index: lastIndex, at: clock(), byHand: !!info.byHand,
      w: s.rect.w, h: s.rect.h, fallback: !!s.fallback, boost: s.boost ?? null,
      band: slimBand(s.band), quality: slimQuality(s.quality), judge: s.judge, ms: s.ms || null,
      take: { outcome: out.outcome, code: out.code, reasons: out.reasons || [] },
      ...(out.whole === false ? { sweep: true } : {}), // なぞり撮りの1枚。切り出した絵は紙の一部のことがあるので、見る・読むのは、元のコマ（full）
    };
  }

  function shotLog(out, cand, info) {
    const s = cand.shot;
    return {
      outcome: out.outcome, code: out.code, text: out.text, reasons: out.reasons || [], pending: !!out.pending, byHand: !!info.byHand,
      suggest: out.suggest || [], attempt: session.attempt,
      band: slimBand(s.band), quality: slimQuality(s.quality), judge: s.judge, ms: s.ms || null,
    };
  }

  /** 保存する件の形（photoIds は、いま保存してある写真の番号） */
  const receiptRow = (r) => ({
    bundleId, seq, bag: r.bag, cover: r.cover, reasons: r.reasons || [],
    byHand: !!r.byHand, endByHand: !!r.endByHand, startedAt: r.startedAt, finishedAt: r.finishedAt,
    shots: r.shots, photoIds: draft.slice(),
  });

  async function closeReceipt(r) {
    const rec = receiptRow(r);
    rec.id = await store.closeReceipt(rec);
    seq += 1;
    draft = [];
    return rec;
  }

  /** 写真を1枚保存して、その写真で終わる1件も、ひとまとまりで書く（保存の待ちが1回で済む） */
  async function addPhotoAndClose(out, cand, info) {
    const rec = receiptRow(out.receipt);
    const r = await store.addPhotoAndClose(photoMeta(out, cand, info), cand, rec);
    rec.photoIds = [...rec.photoIds, r.photoId];
    rec.id = r.receiptId;
    seq += 1;
    draft = [];
    return { photoId: r.photoId, receipt: rec };
  }

  /** 保存に失敗したときの巻き戻し。finished は、この呼び出しで進行の係が閉じた件の数 */
  async function rollback(finished, e) {
    for (let i = 0; i < finished; i++) session.undoLast();
    session.discard();
    const ids = draft.slice();
    draft = []; held = null;
    if (ids.length) await store.deletePhotos(ids).catch(() => {});
    const err = new Error('保存できませんでした');
    err.code = 'save_failed';
    err.cause = e;
    return err;
  }

  /** 進行の係の答え（out）に合わせて、保存・保留・件を閉じる */
  async function settle(out, cand, info = {}) {
    const res = { out, photoId: null, receipt: null, next: null };
    held = out.pending ? cand : null;
    try {
      if (out.keep && !cand) throw new Error('保存する写真がありません');
      if (out.keep && out.receipt && store.addPhotoAndClose) {
        // この1枚で、1件が終わる（短いレシートは、いつもこれ）。写真と件を、ひとまとまりで書く
        const r = await addPhotoAndClose(out, cand, info);
        res.photoId = r.photoId;
        res.receipt = r.receipt;
      } else {
        if (out.keep) {
          res.photoId = await store.addPhoto(photoMeta(out, cand, info), cand);
          draft.push(res.photoId);
        }
        if (out.receipt) res.receipt = await closeReceipt(out.receipt);
      }
    } catch (e) {
      throw await rollback(out.receipt ? 1 : 0, e);
    }
    if (!out.keep && cand && info.log !== false) await trace('shot', shotLog(out, cand, info), cand);
    return res;
  }

  /** 撮った1コマを判定して、保存する */
  async function shot(cand, { byHand = false } = {}) {
    const out = session.take(cand.shot, { now: clock(), frame: cand.small || null, byHand });
    return settle(out, cand, { byHand });
  }

  /** 手のボタン「つながっている」「読めるので済みにする」。保留の1コマを受け入れる */
  async function confirm() {
    sync();
    const cand = held;
    const out = session.confirm({ now: clock() });
    if (!out) return { out: null, photoId: null, receipt: null, next: null };
    const res = await settle(out, cand, { log: false });
    await trace('button', { button: 'confirm', outcome: out.outcome, code: out.code });
    return res;
  }

  /**
   * 手のボタン「このレシートは終わり」。
   *   ・保留の1コマが「紙のはしが隠れている」→ それを最後の1枚として受け入れる
   *   ・それ以外 → 受け入れた分だけで、この件を閉じる。保留の1コマが「前の写真とつながっていない」なら、
   *     次の件の1枚目として判定し直す（その結果は next に入る）
   */
  async function endHere({ auto = false } = {}) {
    sync();
    const cand = held;
    const out = session.endHere({ now: clock(), auto }); // auto: 紙がどいたので、ひとりでに終わる（なぞり撮り）
    if (!out) return { out: null, photoId: null, receipt: null, next: null };
    if (out.keep) {
      const res = await settle(out, cand, { log: false });
      await trace('button', { button: 'end', outcome: out.outcome, code: out.code, last: true });
      return res;
    }
    held = null;
    const res = { out, photoId: null, receipt: null, next: null };
    try {
      if (out.receipt) res.receipt = await closeReceipt(out.receipt);
    } catch (e) {
      // 次の件として受けた分も、無かったことにする
      const n = (out.next && out.next.receipt ? 1 : 0) + (out.receipt ? 1 : 0);
      throw await rollback(n, e);
    }
    if (out.next) res.next = await settle(out.next, cand, { log: false });
    await trace(auto ? 'auto' : 'button', { button: 'end', outcome: out.outcome, code: out.code, next: out.next ? out.next.outcome : null });
    return res;
  }

  /**
   * 手のボタン「目視にする」。いまの件を、目視の袋へ。
   * 途中の写真も保留の1コマも無いときは { needShot: true } を返す。画面の側で1コマ撮って、それを fresh に渡して呼び直す。
   */
  async function manual(fresh = null) {
    sync();
    const now = clock();
    let cand = held;
    let out = session.toManual({ now });
    if (!out) {
      if (!fresh) return { needShot: true, out: null, photoId: null, receipt: null, next: null };
      cand = fresh;
      out = session.toManual({ now, shot: fresh.shot });
      if (!out) return { needShot: false, out: null, photoId: null, receipt: null, next: null };
    }
    const res = await settle(out, out.keep ? cand : null, { log: false });
    await trace('button', { button: 'manual', outcome: out.outcome, fresh: cand === fresh && !!fresh });
    return res;
  }

  /** いまの件（途中）から、1枚だけ消す（なぞり撮りのときだけ） */
  async function dropPhoto(photoId) {
    const i = draft.indexOf(photoId);
    if (i < 0 || !session.dropShot) return false;
    session.dropShot(i);
    draft.splice(i, 1);
    await store.deletePhotos([photoId]);
    await trace('button', { button: 'drop', index: i, left: draft.length });
    return true;
  }

  /** 手のボタン「このレシートをやり直す」。いまの件（途中）を捨てる。保存した写真も消す */
  async function discard() {
    const r = session.discard();
    const ids = draft.slice();
    draft = []; held = null;
    if (ids.length) await store.deletePhotos(ids);
    await trace('button', { button: 'discard', dropped: r.dropped, deleted: ids.length });
    return { dropped: r.dropped, deleted: ids.length };
  }

  return {
    shot, confirm, endHere, manual, discard, dropPhoto,
    /** いまの件（途中）で、保存した写真の番号 */
    get draftIds() { return draft.slice(); },
    /** 手のボタンの答えを待っている1コマ（画面に出す用） */
    get held() { sync(); return held; },
    /** いまの件（途中）で、保存した写真の枚数 */
    get draftCount() { return draft.length; },
    /** この束で、次に付ける件の番号 */
    get nextSeq() { return seq; },
  };
}
