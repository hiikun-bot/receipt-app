// 1件のレシートについて、「紙として、上から下まで全部撮れたか」をまとめる（画面の右はしの帯の ✓ のもと）。
// 見るのは紙のはしとつなぎ目だけ。中身（頭からおしりまで読めたか）は、読んだあとに verdict.js で見る。

/**
 * @param {Array<{
 *   topKind: 'seen'|'out'|'covered', bottomKind: 'seen'|'out'|'covered',
 *   joint?: { status: string, order?: 'down'|'up' }|null,   // 前の写真とのつなぎ目（1枚目は null）
 *   joinedByHand?: boolean,                                   // 使う人が「つながっている」を押した
 * }>} shots 撮った順
 * @param {{ endByHand?: boolean }} opts endByHand … 使う人が「このレシートは終わり」を押した
 * @returns {{
 *   complete: boolean,
 *   first: 'seen'|'out'|'covered',      // 撮り始めた側のはし
 *   last: 'seen'|'out'|'covered'|'forced', // 撮り終わった側のはし（forced は、手で「終わり」にした）
 *   joints: Array<'ok'|'hand'|'ng'>,
 *   order: 'down'|'up'|null,            // 撮った向き（down: 上から下へ）
 *   problem: string|null,               // first_missing／first_covered／not_joined／direction_changed／last_covered／more
 *   text: string,
 * }}
 */
export function coverage(shots, opts = {}) {
  const none = { complete: false, first: 'out', last: 'out', joints: [], order: null, problem: 'more', text: 'レシートをかざしてください' };
  if (!shots || !shots.length) return none;
  const joints = [];
  let order = null, changed = false;
  for (let i = 1; i < shots.length; i++) {
    const s = shots[i], j = s.joint;
    if (s.joinedByHand) { joints.push('hand'); continue; }
    if (j && j.status === 'joined') {
      const od = j.order || 'down';
      if (order && od !== order) changed = true;
      order = order || od;
      joints.push('ok');
    } else joints.push('ng');
  }
  // 撮った向き。分からなければ、1枚目でどちらのはしが見えたかで決める
  if (!order) order = shots[0].bottomKind === 'seen' && shots[0].topKind !== 'seen' ? 'up' : 'down';
  const a = shots[0], z = shots[shots.length - 1];
  const first = order === 'down' ? a.topKind : a.bottomKind;
  let last = order === 'down' ? z.bottomKind : z.topKind;
  if (last !== 'seen' && opts.endByHand) last = 'forced';
  let problem = null, text = '';
  if (first === 'covered') { problem = 'first_covered'; text = '紙のはしが、指や物で隠れています'; }
  else if (first !== 'seen') { problem = 'first_missing'; text = order === 'down' ? '上のはしから撮ってください' : '下のはしから撮ってください'; }
  else if (changed) { problem = 'direction_changed'; text = 'ずらす向きが途中で変わりました。撮り直してください'; }
  else if (joints.includes('ng')) { problem = 'not_joined'; text = '前の写真とつながっていません。少し戻してください'; }
  else if (last === 'covered') { problem = 'last_covered'; text = '紙のはしが、指や物で隠れています'; }
  else if (last === 'out') { problem = 'more'; text = order === 'down' ? 'つながりました。下へどうぞ' : 'つながりました。上へどうぞ'; }
  const complete = !problem;
  if (complete) text = shots.length > 1 ? `全体が撮れました（${shots.length}枚）` : '全体が撮れました';
  return { complete, first, last, joints, order, problem, text };
}
