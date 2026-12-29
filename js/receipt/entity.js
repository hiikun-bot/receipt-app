// 個人と会社の振り分け（設計メモ 10章）。画面なしで動く。
// 決まり: 会社のカードの末尾が読めたら、日付によらず会社（2026-12-29 さとるさん「確実に会社の方に」）。それ以外は、日付が土台（2026-12-28 決定）。
//   - プライベートのカード → プライベート（経費に入れない。仕事の分なら、人が選びなおす。2026-12-29 さとるさん「カードは個人事業主と、法人とプライベートがある」）
//   - 個人事業のカードで、会社の日付 → 「会社の立て替え」か「会社の経費ではない（私用など）」かを、人に選んでもらう
//   - 番号の印字がない → 日付の決まりのまま
// このファイルは、公開するフォルダ（web/）にある。境目の日付と、自分のカードの登録は、呼ぶ側が渡す。
// 本物の日付・カードの末尾を、このファイルやテストに書かない。

/** 見てほしい理由と、画面に出す言葉 */
export const ENTITY_FLAGS = {
  no_rule: '個人と会社の境目の日付が、設定されていません',
  no_date: '日付が読めていないので、個人か会社かを決められません',
  advance_or_private: '会社の日付ですが、個人事業のカードで払っています。会社の立て替えか、会社の経費ではない（私用など）かを選んでください',
  unknown_card: '登録のないカードです。カードを登録するか、個人か会社かを選んでください',
  card_ambiguous: '同じ末尾のカードが、会社と個人の両方に登録されています。個人か会社かを選んでください',
};

const OWNERS = ['company', 'personal', 'private'];
const NAMES = { company: '会社', personal: '個人事業', private: 'プライベート' };

/**
 * 登録したカードの一覧を、決まった形にそろえる。
 * 1枚のカードに番号が2つ以上あるとき（カード本体と、スマホのタッチ払いの番号など）は、tails に並べて書ける。
 * 末尾が数字4けたでない・owner が会社でも個人でもない行は、捨てる。
 * @param {Array<{ tail?: string, tails?: string[], owner: 'company'|'personal', name?: string }>} list
 * @returns {Array<{ tail: string, owner: 'company'|'personal', name: string }>}
 */
export function normalizeCards(list) {
  const out = [];
  for (const c of Array.isArray(list) ? list : []) {
    if (!c || !OWNERS.includes(c.owner)) continue;
    const tails = [].concat(c.tails != null ? c.tails : [], c.tail != null ? [c.tail] : []);
    for (const t of tails) {
      const tail = String(t == null ? '' : t).normalize('NFKC').replace(/\D/g, '');
      if (tail.length !== 4) continue;
      if (out.some((x) => x.tail === tail && x.owner === c.owner)) continue; // 同じ行は1つに
      out.push({ tail, owner: c.owner, name: c.name == null ? '' : String(c.name).trim() });
    }
  }
  return out;
}

/**
 * 個人事業か、会社かを決める。
 * @param {{ date?: string|null, payment?: { card_tail?: string|null } }} read normalizeRead（verdict.js）でそろえた答え
 * @param {{
 *   companyFrom?: string,   // この日から会社（'YYYY-MM-DD'）。その前の日までは個人事業
 *   cards?: Array<{ tail?: string, tails?: string[], owner: 'company'|'personal', name?: string }>, // 自分のカードの登録
 * }} [opts]
 * @returns {{
 *   entity: 'personal'|'company'|null,          // 個人事業／会社／決められない。flags があるときは、仮の答え
 *   by: 'date'|'card'|'date+card'|'none',       // 何で決めたか
 *   byDate: 'personal'|'company'|null,          // 日付だけで見た答え
 *   cardSeen: boolean,                          // カードの末尾が読めていたか
 *   card: { tail: string, owner: 'company'|'personal', name: string }|null, // 照らして見つかった、自分のカード
 *   advance: boolean,                           // 立て替えの候補（会社の日付で、個人のカード）
 *   flags: string[],                            // 見てほしい理由（ENTITY_FLAGS の名前）。空なら、そのまま通せる
 *   text: string,                               // 画面に出す言葉
 * }}
 */
export function assignEntity(read, opts = {}) {
  const r = read || {};
  const o = opts || {};
  const from = typeof o.companyFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.companyFrom) ? o.companyFrom : null;
  const date = typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null;
  const byDate = from && date ? (date >= from ? 'company' : 'personal') : null;
  const cards = normalizeCards(o.cards);
  const tail = r.payment && typeof r.payment.card_tail === 'string' && /^\d{4}$/.test(r.payment.card_tail) ? r.payment.card_tail : null;
  const hits = tail ? cards.filter((c) => c.tail === tail) : [];
  const owners = [...new Set(hits.map((c) => c.owner))];
  const card = owners.length === 1 ? hits[0] : null;

  const flags = [];
  if (!from) flags.push('no_rule');
  else if (!date) flags.push('no_date');

  let entity = byDate, by = byDate ? 'date' : 'none', advance = false;
  if (tail && cards.length) { // カードの登録がまだ無いときは、日付の決まりだけで進める（毎回たずねない）
    if (!hits.length) flags.push('unknown_card');
    else if (owners.length > 1) flags.push('card_ambiguous');
    else if (card.owner === 'company') {
      entity = 'company';                                                         // 会社のカードは、日付によらず会社
      by = byDate === 'company' ? 'date+card' : 'card';
    } else if (card.owner === 'private') { entity = 'private'; by = 'card'; }
    else if (byDate === 'personal') by = 'date+card';
    else if (byDate === 'company') { advance = true; flags.push('advance_or_private'); }
    // 個人のカードで、日付が読めていない → 個人事業の分か、会社の立て替えか、決められない（上の no_date のまま）
  }

  let text;
  if (flags.length) text = flags.map((f) => ENTITY_FLAGS[f]).join('／');
  else text = `${NAMES[entity]}（${{ 'date+card': '日付とカードが合っています', card: `${card && card.owner === 'private' ? 'プライベート' : '会社'}のカードで` }[by] || '日付で'}）`;
  if (flags.length && entity) text = `仮に${NAMES[entity]}。${text}`;
  return { entity, by, byDate, cardSeen: !!tail, card, advance, flags, text };
}
