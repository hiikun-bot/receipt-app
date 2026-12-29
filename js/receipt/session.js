// 撮影の進行を決める係。画面もカメラも使わない（決めるだけ）。Node でもテストできる。
//
// 役目は2つ。
//   look() … かざしている間（1秒に数回）。「いま撮るか」と、画面に出す案内を決める。
//   take() … 撮ったあと。その1コマを受け入れるか・もう一度か・どの袋へ入れるかを決める。
// 1件のレシートは、「1枚目（紙のはしが見える）→ 重ねて続き → 反対のはしが見える」で終わる。
//
// 画面の側がやること（この係はやらない）
//   ・カメラの映像から、小さな写し（長い辺 640px ほど）と、保存する大きさのコマを取る
//   ・look() が shoot と言ったら、コマを pipeline.js の processShot に通して、その結果を take() に渡す
//   ・take() が keep と言った写真を保存する。pending（保留）の写真は、手のボタンの答えが出るまで持っておく
//
// 数字（SESSION_DEFAULTS）は、どれも仮。実際の iPhone では、まだ確かめていない。

import { detectBand } from './band.js';
import { bandSignature, compareSignatures } from './motion.js';
import { findJointEither, samePaper } from './joint.js';
import { coverage } from './cover.js';
import { JUDGE_DEFAULTS, REASON_TEXT, tooTilted } from './quality.js';

export const SESSION_DEFAULTS = {
  // しま模様の食い違い（motion.js）は、作りものの場面で、同じ所が 0.01〜0.07、別の所が 0.20 以上だった。そのあいだに線を引いている
  // 手に持ってかざすと、紙もスマホも少し動く。机に置く前提の線（縦のずれ 0.008・かどの動き 0.02）だと、止めたつもりでも撮らなかった
  // （実際の iPhone の画面収録。設計メモ 4-16）。ぶれた写真は、撮ったあとの判定（ぶれ）で「もう一度」になる
  STILL_SHIFT: 0.016,  // 止まっているとみなす、1コマの間の縦のずれ（画面の高さに対して）
  STILL_RESID: 0.12,   // 止まっているとみなす、しま模様の食い違い（0〜1）
  STILL_CORNER: 0.03,  // 止まっているとみなす、紙のかどの動き（画面の長い辺に対して）
  STABLE_NEED: 2,      // 続けて何コマ止まっていたら撮るか
  SAME_RESID: 0.12,    // 前に撮った所と、しま模様がこれより合っていれば「まだ同じ所」（撮らない）
  REARM_GONE_MS: 400,  // 1件終わったあと、紙がこれだけ見えなくなったら、次のレシートを受け付ける
  REARM_MOVE: 0.2,     // 1件終わったあと、紙がこれより大きく動いたら、次のレシートを受け付ける（画面の長い辺に対して）
  RETRY_PAUSE_MS: 1200, // 「もう一度」のあと、次に撮るまでの間
  COVERED_WAIT_MS: 1500, // 紙のはしが隠れているとき、直してもらうのを待つ時間。過ぎたら、そのまま撮って判定に任せる
  COVERED_RETRY: 1,    // 「指や物が、紙にかかっています」だけで「もう一度」にするのは、この回数まで。それでも続いたら、使う人に聞く（手に持つと、指は、どこかにかかる）
  COVERED_ASK_MAX: 0.35, // 聞くのは、隠れた・へこんだ行が、この割合までのとき。もっと多いときは、指ではなく、紙のふちを取りちがえていることがある（大きく傾いた紙など）ので、聞かずに「もう一度」のまま
  MISS_SUGGEST: 2,     // うまくいかないのがこの回数つづいたら、手のボタンをすすめる
  KEEP_PREV: 6,        // 「いま撮ったのと同じレシート」を見分けるために、前の件の写しを何枚まで持っておくか
};

/** 画面に出す言葉 */
export const GUIDE_TEXT = {
  place: 'レシートを画面に入れてください',
  hold: 'そのまま',
  need_end: '紙の上のはし（または下のはし）が入るようにしてください',
  end_covered: '紙のはしが、指や物で隠れています',
  side_clipped: REASON_TEXT.side_clipped,
  sideways: REASON_TEXT.sideways,
  tilt: REASON_TEXT.tilt,
  continue_down: '続きをかざしてください（下へ）',
  continue_up: '続きをかざしてください（上へ）',
  go_down: '下へずらしてください',
  go_up: '上へずらしてください',
  first_down: '1枚目を撮りました。下へずらしてください',
  first_up: '1枚目を撮りました。上へずらしてください',
  joined_down: 'つながりました。下へどうぞ',
  joined_up: 'つながりました。上へどうぞ',
  same_place: 'まだ同じ所です。もう少しずらしてください',
  covered_area: 'ここは、もう撮れています',
  not_joined: '前の写真とつながっていません。少し戻してください',
  other_receipt: '前のレシートが、まだ終わっていません',
  ask_joined: '重なった所が見分けられません。つながっていれば「つながっている」を押してください',
  ask_end: '紙のはしが、指や物で隠れています。紙がここで終わりなら「このレシートは終わり」を押してください',
  ask_faint: '字が薄い所があります。画面で読めれば「読めるので済みにする」、読めなければ「目視にする」を押してください',
  ask_covered: '指や物が、紙にかかっているようです。字が隠れていなければ「読めるので済みにする」を押してください。隠れていたら、持ちかえてください',
  same_again: 'このレシートは、いま撮ったものと同じです',
  done: '済みの袋へ',
  wait: '待ち置きへ（あとで「中身 ✓」が出たら、済みの袋へ）',
  manual: '目視の袋へ',
  next: '次のレシートをどうぞ',
};

const BAG_TONE = { done: 'good', wait: 'good', manual: 'bad' };

/**
 * @param {object} opts SESSION_DEFAULTS を上書きする分。thresholds は、その場の判定の合格ライン（JUDGE_DEFAULTS を上書きする分）
 */
export function createSession(opts = {}) {
  const o = { ...SESSION_DEFAULTS, ...opts };
  const judgeT = { ...JUDGE_DEFAULTS, ...(opts.thresholds || {}) };
  const maxRetry = judgeT.MAX_RETRY;

  const receipts = [];  // 終わった件（撮った順）
  let seq = 0;
  let phase = 'idle';   // idle（次の1件を待っている）／shooting（1件の途中）／cooldown（1件終わって、紙がどくのを待っている）
  let cur = null;       // いまの件 { shots: [], attempts, misses, startedAt }
  let pending = null;   // 手のボタンの答えを待っている1コマ { kind: 'joint'|'end'|'faint'|'covered', shot, joint, okByHand, other }
  let prevKept = null;  // 前の件 { seq, bag, joints: [つなぎ目用の写し] }（同じレシートをすぐ撮り直していないかを見る）
  let skipSameCheck = false; // 手で「次を撮る」を押したあとは、同じレシートでも通す（わざと2枚目を入れるとき）
  // かざしている間の覚え
  let prevSig = null, stable = 0, goneSince = null, coveredSince = null;
  let movedLatch = true; // 前に撮ってから、紙が動いたか（止まっていないコマが1つでもあったか）
  let lastShotSig = null, lastShotEnds = null, holdUntil = 0, afterRetry = false; // lastShotEnds は [上, 下]
  let lastShotCovered = false; // 前に撮った1コマが「指や物が、紙にかかっています」だったか（指がどいたら、動かしていなくても撮り直す）
  let lastText = null;  // いま出している結果の言葉（次のコマを撮るまで出し続ける）

  const expectedOrder = () => {
    if (!cur || !cur.shots.length) return null;
    for (const s of cur.shots) if (s.joint && s.joint.status === 'joined' && !s.joinedByHand) return s.joint.order || 'down';
    const a = cur.shots[0];
    return a.bottomKind === 'seen' && a.topKind !== 'seen' ? 'up' : 'down';
  };
  const cover = (endByHand = false) => coverage(cur ? cur.shots : [], { endByHand });
  const startCur = (now) => { if (!cur) cur = { shots: [], attempts: 0, misses: 0, startedAt: now }; return cur; };
  /** 隠れた・へこんだ行の割合（その場の判定の「指や物が、紙にかかっています」と同じ数え方） */
  const coverFrac = (band) => (band && band.found ? ((band.hiddenRows || 0) + (band.dentRows || 0)) / Math.max(1, band.yBottom - band.yTop + 1) : 0);

  /** 1件を終わらせる */
  function finish(bag, { reasons = [], endByHand = false, now = 0 } = {}) {
    const c = cover(endByHand);
    seq += 1;
    const receipt = {
      seq, bag,
      shots: cur.shots.map(({ forJoint, ...meta }) => meta),
      cover: c, endByHand, reasons,
      byHand: endByHand || cur.shots.some((s) => s.joinedByHand || s.okByHand),
      startedAt: cur.startedAt, finishedAt: now,
    };
    receipts.push(receipt);
    prevKept = { seq, bag, joints: cur.shots.slice(-o.KEEP_PREV).map((s) => s.forJoint).filter(Boolean) };
    cur = null; pending = null; phase = 'cooldown'; goneSince = null; skipSameCheck = false;
    lastText = { code: bag, text: GUIDE_TEXT[bag], tone: BAG_TONE[bag] };
    return receipt;
  }

  /** 1コマを受け入れる（保存する） */
  function accept(shot, { joint = null, joinedByHand = false, okByHand = false, endByHand = false, now = 0 } = {}) {
    const c0 = startCur(now);
    c0.shots.push({
      topKind: shot.band.found ? shot.band.topKind : 'out',
      bottomKind: shot.band.found ? shot.band.bottomKind : 'out',
      joint: joint ? { status: joint.status, order: joint.order || 'down', offset: joint.offset ?? null, overlap: joint.overlap ?? null, score: joint.score ?? null, cutA: joint.cutA ?? null, cutB: joint.cutB ?? null, cutInText: joint.cutInText ?? null } : null,
      joinedByHand, okByHand,
      verdict: shot.judge.verdict, reasons: shot.judge.reasons,
      forJoint: shot.forJoint,
    });
    c0.attempts = 0; c0.misses = 0; pending = null;
    const shotIndex = c0.shots.length - 1;
    const c = cover(endByHand);
    if (c.complete) {
      // 1枚で、機械が紙の全体を確かめられたものだけ、すぐ済みの袋へ。
      // 重ねて撮ったもの・つなぎ目や紙のはしを手で決めたものは、待ち置きへ（あとで中身を確かめる）
      const byHand = endByHand || c0.shots.some((s) => s.joinedByHand);
      const bag = c0.shots.length === 1 && !byHand ? 'done' : 'wait';
      const receipt = finish(bag, { endByHand, now });
      return { outcome: 'finished', keep: true, pending: false, shotIndex, tone: BAG_TONE[bag], code: bag, text: `${receipt.cover.text}。${GUIDE_TEXT[bag]}`, reasons: [], suggest: [], receipt, cover: receipt.cover };
    }
    phase = 'shooting';
    const order = expectedOrder();
    const code = c0.shots.length === 1 ? `first_${order}` : `joined_${order}`;
    lastText = { code, text: GUIDE_TEXT[code], tone: 'good' };
    return { outcome: 'accepted', keep: true, pending: false, shotIndex, tone: 'good', code, text: GUIDE_TEXT[code], reasons: [], suggest: [], cover: c };
  }

  /**
   * 受け入れない（保存しない）。pend を渡すと、手のボタンの答えを待つ。
   * suggest は、すぐすすめる手のボタン。late は、うまくいかないのが続いたときだけすすめるボタン（「目視にする」は、いつも入る）
   */
  function reject(code, { pend = null, suggest = [], late = [], tone = 'warn', reasons = [], text = null, miss = true } = {}) {
    if (cur && miss) cur.misses += 1;
    pending = pend;
    lastText = { code, text: text || GUIDE_TEXT[code] || code, tone };
    const stuck = !!cur && cur.misses >= o.MISS_SUGGEST;
    return { outcome: code, keep: false, pending: !!pend, tone, code, text: lastText.text, reasons, suggest: [...new Set([...suggest, ...(stuck ? [...late, 'manual'] : [])])], cover: cover() };
  }

  /**
   * 撮った1コマを判定する。
   * @param {object} shot pipeline.js の processShot の結果
   * @param {{ now?: number, frame?: {rgba,w,h}|null, byHand?: boolean }} info
   *   frame は、帯をさがすのに使った小さな写し（あれば、動きの基準にする）。byHand は、手でシャッターを押したとき。
   *   （_okByHand は、この係の中だけで使う印。「読めるので済みにする」を押したあとの判定のやり直し）
   * @returns {{
   *   outcome: string,   // accepted／finished／retry／need_end／end_covered／same_place／covered_area／not_joined／other_receipt／ask_joined／ask_end／ask_faint／ask_covered／same_again
   *   keep: boolean,     // このコマを保存するか
   *   pending: boolean,  // 手のボタンの答えを待っているか（その間、画面の側でコマを持っておく）
   *   shotIndex?: number, receipt?: object,
   *   tone: 'good'|'warn'|'bad', code: string, text: string, reasons: string[],
   *   suggest: string[], // すすめる手のボタン（joined／end／ok／manual）
   *   cover: object,     // 紙として、どこまで撮れたか（cover.js）
   * }}
   */
  function take(shot, info = {}) {
    const now = info.now ?? 0;
    // 動きの基準を、このコマに合わせる
    if (info.frame && shot.band && shot.band.found) lastShotSig = bandSignature(info.frame.rgba, info.frame.w, info.frame.h, shot.band);
    else lastShotSig = prevSig;
    lastShotEnds = shot.band && shot.band.found ? [shot.band.topKind, shot.band.bottomKind] : null;
    lastShotCovered = shot.judge.reasons.includes('covered');
    movedLatch = false; afterRetry = false; stable = 0;
    if (phase === 'cooldown') {
      // 1件終わったあと。手で押したときだけ、次の件として受ける（わざと同じレシートをもう1枚、を通せる）
      if (!info.byHand) return { outcome: 'ignored', keep: false, pending: false, tone: 'warn', code: 'next', text: GUIDE_TEXT.next, reasons: [], suggest: [], cover: cover() };
      phase = 'idle'; skipSameCheck = true;
    }
    if (info.byHand && !cur) skipSameCheck = true;
    const c0 = startCur(now);
    pending = null;
    const v = shot.judge.verdict;
    // 指や物が紙にかかっている「だけ」の1コマ（ほかの理由は無い）。手に持ってかざすと、指は、どこかにかかる。
    // 字が隠れているかは、機械では分からないので、COVERED_RETRY 回は撮り直して（持ちかえる間をおく）、それでも続いたら、使う人に聞く
    const onlyCovered = shot.judge.reasons.length > 0 && shot.judge.reasons.every((r) => r === 'covered') && coverFrac(shot.band) <= o.COVERED_ASK_MAX;
    const askCovered = () => reject('ask_covered', { pend: { kind: 'covered', shot }, suggest: ['ok', 'manual'], tone: 'warn', reasons: shot.judge.reasons, miss: false });

    // 1) 写りがだめ
    if (v === 'retry' && !(onlyCovered && info._okByHand)) {
      c0.attempts += 1;
      if (onlyCovered && c0.attempts > o.COVERED_RETRY) return askCovered();
      holdUntil = now + o.RETRY_PAUSE_MS; afterRetry = true;
      const text = shot.judge.texts[0] || 'もう一度';
      lastText = { code: 'retry', text, tone: 'warn' };
      return { outcome: 'retry', keep: false, pending: false, tone: 'warn', code: 'retry', text, reasons: shot.judge.reasons, suggest: [], cover: cover() };
    }
    if (v === 'manual') {
      const onlyFaint = shot.judge.reasons.length && shot.judge.reasons.every((r) => r === 'faint');
      if (onlyFaint && !info._okByHand) {
        // 字が薄い所がある。最後は、使う人が決める
        return reject('ask_faint', { pend: { kind: 'faint', shot }, suggest: ['ok', 'manual'], tone: 'bad', reasons: shot.judge.reasons, miss: false });
      }
      if (onlyCovered && !info._okByHand) return askCovered(); // 指がかかっているだけ。だまって目視の袋へは入れず、聞く
      if (!info._okByHand) {
        // 「もう一度」が続いた・帯が見つからない など。この1コマも残して、目視の袋へ
        c0.shots.push({ topKind: shot.band.found ? shot.band.topKind : 'out', bottomKind: shot.band.found ? shot.band.bottomKind : 'out', joint: null, joinedByHand: false, okByHand: false, verdict: v, reasons: shot.judge.reasons, forJoint: shot.forJoint });
        const shotIndex = c0.shots.length - 1;
        const receipt = finish('manual', { reasons: shot.judge.reasons, now });
        return { outcome: 'finished', keep: true, pending: false, shotIndex, tone: 'bad', code: 'manual', text: `${shot.judge.texts[0] || ''}${shot.judge.texts.length ? '。' : ''}${GUIDE_TEXT.manual}`, reasons: shot.judge.reasons, suggest: [], receipt, cover: receipt.cover };
      }
    }
    const okByHand = !!info._okByHand;
    const top = shot.band.topKind, bottom = shot.band.bottomKind;

    // 2) 1枚目
    if (!c0.shots.length) {
      if (prevKept && prevKept.joints.length && !skipSameCheck) {
        // いま終わったばかりのレシートを、もう一度撮っていないか（紙をどける前に、手が横切っただけ、など）
        for (const pj of prevKept.joints) {
          if (samePaper(pj, shot.forJoint)) { // つながった・同じ所（findJointEither と同じ答え。つなぐ場所までは要らないので、速いほうを使う）
            cur = null; phase = 'cooldown'; goneSince = null;
            const bag = prevKept.bag;
            lastText = { code: 'same_again', text: `${GUIDE_TEXT.same_again}（${GUIDE_TEXT[bag]}）`, tone: 'warn' };
            return { outcome: 'same_again', keep: false, pending: false, tone: 'warn', code: 'same_again', text: lastText.text, reasons: [], suggest: ['shoot'], cover: cover() };
          }
        }
      }
      if (top !== 'seen' && bottom !== 'seen') {
        const covered = top === 'covered' || bottom === 'covered';
        return reject(covered ? 'end_covered' : 'need_end', { reasons: [covered ? 'end_covered' : 'need_end'] });
      }
      const far = top === 'seen' ? bottom : top;
      if (far === 'covered') return reject('ask_end', { pend: { kind: 'end', shot, joint: null, okByHand }, suggest: ['end'], reasons: ['end_covered'] });
      return accept(shot, { okByHand, now });
    }

    // 3) 続き
    const order = expectedOrder();
    const prev = c0.shots[c0.shots.length - 1];
    const j = findJointEither(prev.forJoint, shot.forJoint);
    if (j.status === 'joined') {
      if (j.order !== order) return reject('covered_area', { text: `${GUIDE_TEXT.covered_area}。${GUIDE_TEXT[`go_${order}`]}`, reasons: ['covered_area'] });
      const far = order === 'down' ? bottom : top;
      if (far === 'covered') return reject('ask_end', { pend: { kind: 'end', shot, joint: j, okByHand }, suggest: ['end'], reasons: ['end_covered'] });
      return accept(shot, { joint: j, okByHand, now });
    }
    if (j.status === 'same_place') return reject('same_place', { text: `${GUIDE_TEXT.same_place}（${order === 'down' ? '下へ' : '上へ'}）`, reasons: ['same_place'] });
    if (j.status === 'no_match') {
      // 撮り始めた側のはしが、また見えている → 別のレシートを映した
      const startAgain = order === 'down' ? top === 'seen' : bottom === 'seen';
      if (startAgain) return reject('other_receipt', { pend: { kind: 'joint', shot, joint: j, okByHand, other: true }, suggest: ['end'], reasons: ['other_receipt'] });
      return reject('not_joined', { pend: { kind: 'joint', shot, joint: j, okByHand }, late: ['joined', 'end'], reasons: ['not_joined'] });
    }
    // ambiguous（同じような行のくり返し）・blank（重なった所が空白）→ 機械では決められない
    return reject('ask_joined', { pend: { kind: 'joint', shot, joint: j, okByHand }, suggest: ['joined'], reasons: [j.status], miss: false });
  }

  /**
   * 手のボタン「つながっている」「読めるので済みにする（字が薄い・指がかかっている）」「このレシートは終わり（保留の1コマを最後として）」の答え。
   * 保留の1コマを受け入れる。
   */
  function confirm(info = {}) {
    if (!pending) return null;
    const now = info.now ?? 0;
    const p = pending;
    pending = null;
    if (p.kind === 'faint' || p.kind === 'covered') return take(p.shot, { now, _okByHand: true });
    if (p.kind === 'end') return accept(p.shot, { joint: p.joint, okByHand: p.okByHand, endByHand: true, now });
    // joint
    return accept(p.shot, { joint: p.joint, joinedByHand: true, okByHand: p.okByHand, now });
  }

  /**
   * 手のボタン「このレシートは終わり」。受け入れた分だけで、この件を終わりにする。
   * 保留の1コマが「紙のはしが隠れている」だったら、それを最後の1枚として受け入れる。
   * 保留の1コマが「前の写真とつながっていない」だったら、次のレシートの1枚目として判定し直す（next に結果が入る）。
   */
  function endHere(info = {}) {
    const now = info.now ?? 0;
    if (pending && pending.kind === 'end') return confirm(info);
    if (!cur || !cur.shots.length) return null;
    const p = pending;
    pending = null;
    const receipt = finish('wait', { endByHand: true, now });
    const out = { outcome: 'finished', keep: false, pending: false, tone: 'good', code: 'wait', text: `${receipt.cover.text}。${GUIDE_TEXT.wait}`, reasons: [], suggest: [], receipt, cover: receipt.cover, next: null };
    if (p && p.kind === 'joint') {
      phase = 'idle'; skipSameCheck = true; // 別のレシートだと、使う人が言っている
      out.next = take(p.shot, { now, _okByHand: p.okByHand });
    }
    return out;
  }

  /**
   * 手のボタン「目視にする」。いまの件を、目視の袋へ。
   * 保留の1コマがあれば、それも入れる。info.shot に、その場で撮った1コマ（processShot の結果）を渡せば、それを入れる。
   * 写真が1枚も無ければ、何もしない（null）。画面の側で1コマ撮ってから、shot を付けて呼ぶ。
   */
  function toManual(info = {}) {
    const now = info.now ?? 0;
    if (phase === 'cooldown') { if (!info.shot) return null; phase = 'idle'; }
    const c0 = startCur(now);
    let shotIndex = null;
    const s = info.shot || (pending && pending.shot);
    if (s) {
      const j = !info.shot && pending && pending.joint;
      c0.shots.push({ topKind: s.band.found ? s.band.topKind : 'out', bottomKind: s.band.found ? s.band.bottomKind : 'out', joint: j ? { status: j.status, order: j.order || 'down' } : null, joinedByHand: false, okByHand: false, verdict: s.judge.verdict, reasons: s.judge.reasons, forJoint: s.forJoint });
      shotIndex = c0.shots.length - 1;
    }
    if (!c0.shots.length) { cur = null; return null; }
    const receipt = finish('manual', { reasons: ['by_hand'], now });
    return { outcome: 'finished', keep: shotIndex != null, pending: false, shotIndex, tone: 'bad', code: 'manual', text: GUIDE_TEXT.manual, reasons: ['by_hand'], suggest: [], receipt, cover: receipt.cover };
  }

  /** 手のボタン「このレシートをやり直す」。いまの件を捨てる（保存した写真を消すのは、画面の側）。捨てた枚数を返す */
  function discard() {
    const n = cur ? cur.shots.length : 0;
    cur = null; pending = null; phase = 'idle'; lastText = null; movedLatch = true; afterRetry = false;
    return { dropped: n };
  }

  /**
   * 直前に終わった1件を、無かったことにする（写真の保存に失敗したとき）。
   * 同じレシートを、すぐ撮り直せる（「いま撮ったものと同じです」と言わない）。途中の件があれば、それも捨てる。
   * @returns {object|null} 取り消した件（無ければ null）
   */
  function undoLast() {
    const r = receipts.pop() || null;
    if (r) seq -= 1;
    prevKept = null; cur = null; pending = null; phase = 'idle'; lastText = null;
    movedLatch = true; afterRetry = false; lastShotSig = null; lastShotEnds = null; lastShotCovered = false; goneSince = null;
    return r;
  }

  /**
   * かざしている間。小さな写し（長い辺 640px ほど）を渡す。
   * @param {{ rgba: Uint8ClampedArray|Uint8Array, w: number, h: number }} frame
   * @param {number} now 時刻（ms）
   * @returns {{
   *   shoot: boolean,   // いま撮る
   *   band: object,     // 見つけた帯（画面に線を描く用）
   *   still: boolean,
   *   guide: { code: string, text: string, tone: 'info'|'good'|'warn'|'bad' },
   *   phase: string, motion: object|null,
   * }}
   */
  function look(frame, now = 0) {
    const band = detectBand(frame.rgba, frame.w, frame.h);
    const sig = band.found ? bandSignature(frame.rgba, frame.w, frame.h, band) : null;
    const m = sig && prevSig ? compareSignatures(prevSig, sig) : null;
    const still = !!m && m.known && Math.abs(m.shiftFrac) <= o.STILL_SHIFT && m.resid <= o.STILL_RESID && m.corners <= o.STILL_CORNER;
    if (band.found && !still) movedLatch = true;
    stable = still ? stable + 1 : 0;
    prevSig = sig;
    if (band.found) goneSince = null; else if (goneSince == null) goneSince = now;
    const gone = !band.found && now - goneSince >= o.REARM_GONE_MS;
    const out = (shoot, code, tone = 'info', text = null) => ({ shoot, band, still, guide: { code, text: text || GUIDE_TEXT[code] || code, tone }, phase, motion: m });
    const sticky = () => (lastText ? out(false, lastText.code, lastText.tone, lastText.text) : null);

    // 1件終わったあと：紙がどくのを待つ
    if (phase === 'cooldown') {
      let rearm = gone;
      if (!rearm && sig && lastShotSig && lastShotSig.corners && sig.corners) rearm = compareSignatures(lastShotSig, sig).corners > o.REARM_MOVE;
      if (!rearm) return out(false, lastText ? lastText.code : 'next', lastText ? lastText.tone : 'info', `${lastText ? lastText.text + '。' : ''}${GUIDE_TEXT.next}`);
      phase = 'idle'; lastText = null; lastShotSig = null; lastShotEnds = null; lastShotCovered = false; movedLatch = true; stable = 0;
    }
    // 1枚目がうまくいかないまま、紙がどいた → 数え直す
    if (cur && !cur.shots.length && gone) { cur = null; pending = null; lastText = null; movedLatch = true; afterRetry = false; }

    const inProgress = !!cur && cur.shots.length > 0;
    const order = expectedOrder();
    if (!band.found) {
      coveredSince = null;
      if (inProgress) return sticky() || out(false, `continue_${order}`);
      if (lastText && !gone) return sticky();
      // 下敷きだけの画面は、明るさの差が無い（low_contrast）。それは困りごとではないので、ふつうの案内を出す
      const why = band.why && !['no_paper', 'low_contrast'].includes(band.why) && REASON_TEXT[band.why] ? band.why : null;
      return why ? out(false, why, 'warn', REASON_TEXT[why]) : out(false, 'place');
    }
    // 手のボタンの答えを待っている間は、その問いを出したまま。紙を動かして止めたら、撮り直す
    const waitingAnswer = !!pending;
    if (band.sideClipped) return out(false, band.sideways ? 'sideways' : 'side_clipped', 'warn');
    if (tooTilted(band, judgeT)) return out(false, 'tilt', 'warn');
    // 「指や物が、紙にかかっているようです」の答えを待っている間は、指がどいた（かざしている絵で、隠れた・へこんだ行が、線より少なくなった）ときだけ、撮り直す。
    // 手に持った紙は、いつも少し動く。動くたびに撮り直すと、問いが出たり消えたりして、答えのボタンを押せない
    const coveredNow = coverFrac(band) > judgeT.MAX_COVER;
    if (pending && pending.kind === 'covered' && coveredNow) return sticky() || out(false, 'ask_covered', 'warn');
    // 紙のはし。1枚目は、どちらかのはしが見えていること（紙の途中からは撮らない）
    const top = band.topKind, bottom = band.bottomKind;
    const noEnd = !inProgress && top !== 'seen' && bottom !== 'seen';
    if (noEnd && top !== 'covered' && bottom !== 'covered') { coveredSince = null; return out(false, 'need_end', 'warn'); }
    // はしが指などで隠れているときは、直してもらうのを少し待つ。
    // 直らなければ、そのまま撮って判定に任せる（紙がそこで終わっている・ぼけて「隠れている」に見えているだけ、のことがある）
    const far = inProgress ? (order === 'down' ? bottom : top) : (top === 'seen' ? bottom : top);
    if (noEnd || far === 'covered') {
      if (coveredSince == null) coveredSince = now;
      if (now - coveredSince < o.COVERED_WAIT_MS) return (waitingAnswer && sticky()) || out(false, 'end_covered', 'warn');
    } else coveredSince = null;
    // 撮ってよいか
    let ready;
    if (afterRetry) ready = now >= holdUntil; // 「もう一度」のあとは、少し間をおいて、そのまま撮り直す
    else if (!lastShotSig) ready = true;      // この紙では、まだ撮っていない
    else {
      const same = compareSignatures(lastShotSig, sig);
      const samePlace = same.known && same.resid <= o.SAME_RESID;
      // 動かしていないなら、撮らない。ただし、はしの見え方が良くなったら（指をどけた・はしが入った）撮り直す
      const better = (was, is) => was !== is && (is === 'seen' || was === 'covered');
      const endsBetter = !lastShotEnds || better(lastShotEnds[0], top) || better(lastShotEnds[1], bottom);
      const coverBetter = lastShotCovered && !coveredNow; // 指がどいた
      ready = movedLatch || !samePlace || endsBetter || coverBetter;
    }
    if (!ready) {
      if (lastText) return sticky();
      return out(false, inProgress ? `go_${order}` : 'hold');
    }
    if (stable >= o.STABLE_NEED) return out(true, 'hold', 'good');
    if (lastText && (waitingAnswer || afterRetry)) return sticky();
    return out(false, 'hold');
  }

  return {
    look, take, confirm, endHere, toManual, discard, undoLast,
    /** この紙で「もう一度」になった回数（processShot の attempt に渡す） */
    get attempt() { return cur ? cur.attempts : 0; },
    get phase() { return phase; },
    get pending() { return pending ? { kind: pending.kind, other: !!pending.other } : null; },
    /** いまの件（途中）の、紙としての撮れ具合 */
    get cover() { return cover(); },
    get shotsInProgress() { return cur ? cur.shots.length : 0; },
    get receipts() { return receipts; },
    /** 束のまとめ（済み・待ち置き・目視の件数） */
    counts() {
      const c = { done: 0, wait: 0, manual: 0, total: receipts.length };
      for (const r of receipts) c[r.bag] += 1;
      return c;
    },
    maxRetry,
  };
}
