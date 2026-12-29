// 中身の判定（頭からおしりまで読めているか）。AIが書き出した数字と印を、プログラムが機械的に確かめる。
// AIには合否を返させない（設計メモ 6章）。画面なしで動く。
//
// AIの答えの形（read）
// {
//   kind: 'receipt'|'handwritten'|'card_slip'|'other',   // 紙の種類
//   store: { name, branch, tel }, reg_no: 'T'+13桁, date: 'YYYY-MM-DD', time: 'HH:MM',
//   items: [{ name, qty, unit_price, amount, tax_rate, kind: 'item'|'discount'|'other' }],
//   item_count_printed,                                   // 印字の「お買上点数」
//   subtotal, tax_lines: [{ rate, base, tax, included }], total,
//   payment: { method: 'cash'|'card'|'emoney'|'qr'|'points'|'mixed'|'other'|'unknown', detail, tendered, change, card_no, card_name },
//     ※ method が unknown でも、「お預り − 合計 ＝ お釣り」が合えば、こちらで現金とみなす（payment.inferred = true）
//     ※ card_no は、カード・電子マネーの番号の印字（伏せ字も、そのまま）。そろえたあとは、見えている末尾の4けたを card_tail に入れる
//       （どのカードで払ったかの手がかり。設計メモ 10章。頼み方の版 3 から。それより前の答えには無い）
//   receipt_no, other_nos: [{ label, value }],
//   issuer, proviso,                                      // 手書きの領収書: 発行者・但し書き
//   marks: { continued, page, totals_seen: [..], dates_seen: [..] },
//   photos: [{ first_line, last_line }], unreadable: [{ where, note }],
// }

/** 金額を数にする（"¥1,280"・"1,280円"・"▲50"・"-50" など）。読めなければ null */
export function toAmount(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : null;
  let s = String(v).normalize('NFKC').replace(/[,\s円¥\\]/g, '');
  const neg = /^[-−▲△]/.test(s) || /^\(.*\)$/.test(s);
  s = s.replace(/[-−▲△()]/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Math.round(Number(s));
  return neg ? -n : n;
}

/** 日付を YYYY-MM-DD にそろえる。読めなければ null */
export function toDate(v) {
  if (!v) return null;
  const s = String(v).normalize('NFKC').trim();
  let m = s.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (!m) {
    const r = s.match(/^(?:令和|R)\s*(\d{1,2})[-/.年](\d{1,2})[-/.月](\d{1,2})/i);
    if (r) m = [null, String(2018 + Number(r[1])), r[2], r[3]];
  }
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 時刻を HH:MM にそろえる。読めなければ null */
export function toTime(v) {
  if (!v) return null;
  const m = String(v).normalize('NFKC').match(/(\d{1,2})[:時](\d{2})/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

/** 登録番号を「T＋13桁」にそろえる。13桁でなければ null */
export function toRegNo(v) {
  if (!v) return null;
  const s = String(v).normalize('NFKC').replace(/[\s-]/g, '').toUpperCase();
  const m = s.match(/^T?(\d{13})$/);
  return m ? `T${m[1]}` : null;
}

const CARD_PART = /[\d*Xx●○■#][\d*Xx●○■#\s-]*[\d*Xx●○■#]/g; // 数字と伏せ字（* X ● など）の並び。あいだの空白と - は、区切り

/**
 * カード・電子マネーの番号の印字を読む（"************1234"・"XXXX-XXXX-XXXX-1234"・"1234 56** **** 1234" など）。
 * - no   … 番号の部分だけ（伏せ字も、印字のまま。区切りは取る）。番号がそのまま見えているときは、頭の6けたと末尾の4けたのほかを * にする（全部の番号を残さない）
 * - tail … 見えている末尾の4けた。末尾が伏せてある・数字が4けたに足りないときは null（まちがった手がかりにしない）
 * 承認番号・伝票番号のような数字だけの並びを、カードの番号とまちがえないように、伏せ字の入った並びを先に見る。
 * 数字だけの並びは、「4けた」（末尾だけの印字）か「12けた以上」（番号がそのまま）のときだけ、カードの番号とみなす。
 * @returns {{ no: string, tail: string|null }}
 */
export function toCardNo(v) {
  if (v == null || v === '') return { no: '', tail: null };
  const s = String(v).normalize('NFKC').replace(/[‐‑‒–—―−ー]/g, '-'); // いろいろな横棒を - にそろえる
  const parts = (s.match(CARD_PART) || []).map((p) => p.replace(/[\s-]/g, ''));
  const masked = parts.filter((p) => /\D/.test(p));
  const plain = parts.filter((p) => !/\D/.test(p) && (p.length === 4 || p.length >= 12));
  const pick = masked.length ? masked[masked.length - 1] : (plain.length ? plain[plain.length - 1] : null);
  if (!pick) return { no: '', tail: null };
  const m = pick.match(/(\d{4,})$/);
  const digits = pick.replace(/\D/g, '').length;
  let no = pick;
  if (digits > 10) { let seen = 0; no = pick.replace(/\d/g, (d) => { seen += 1; return seen <= 6 || seen > digits - 4 ? d : '*'; }); }
  return { no, tail: m ? m[1].slice(-4) : null };
}

const str = (v) => (v == null ? '' : String(v).trim());

/** AIの答えを、決まった形にそろえる（数は数に、空は null に） */
export function normalizeRead(raw) {
  const r = raw || {};
  const items = (Array.isArray(r.items) ? r.items : []).map((it) => {
    const kind = ['item', 'discount', 'other'].includes(it && it.kind) ? it.kind : 'item';
    let amount = toAmount(it && it.amount);
    if (kind === 'discount' && amount != null && amount > 0) amount = -amount; // 値引きは、引く向きにそろえる
    const qty = it && it.qty != null && Number.isFinite(Number(it.qty)) ? Number(it.qty) : 1;
    return { name: str(it && it.name), qty, unit_price: toAmount(it && it.unit_price), amount, tax_rate: it && it.tax_rate != null ? Number(it.tax_rate) : null, kind };
  });
  const pay = r.payment || {};
  const marks = r.marks || {};
  const methods = ['cash', 'card', 'emoney', 'qr', 'points', 'mixed', 'other', 'unknown'];
  const total = toAmount(r.total);
  const card = toCardNo(pay.card_no);
  const payment = { method: methods.includes(pay.method) ? pay.method : 'unknown', detail: str(pay.detail), tendered: toAmount(pay.tendered), change: toAmount(pay.change), inferred: false,
    card_no: card.no, card_tail: card.tail, card_name: str(pay.card_name) };
  // 「現金」の印字がなく「お預り」「お釣り」だけのレシートは多い。AIが「分からない」と書いても、計算が合えば現金とみなす
  if (payment.method === 'unknown' && total != null && payment.tendered != null && payment.change != null && payment.tendered - total === payment.change) {
    payment.method = 'cash'; payment.inferred = true;
  }
  return {
    kind: ['receipt', 'handwritten', 'card_slip', 'other'].includes(r.kind) ? r.kind : 'receipt',
    store: { name: str(r.store && r.store.name), branch: str(r.store && r.store.branch), tel: str(r.store && r.store.tel) },
    reg_no: toRegNo(r.reg_no), reg_no_raw: str(r.reg_no),
    date: toDate(r.date), time: toTime(r.time),
    items,
    item_count_printed: toAmount(r.item_count_printed),
    subtotal: toAmount(r.subtotal),
    tax_lines: (Array.isArray(r.tax_lines) ? r.tax_lines : []).map((t) => ({ rate: t && t.rate != null ? Number(t.rate) : null, base: toAmount(t && t.base), tax: toAmount(t && t.tax), included: t ? t.included !== false : true })),
    total,
    payment,
    receipt_no: str(r.receipt_no) || null,
    other_nos: (Array.isArray(r.other_nos) ? r.other_nos : []).map((x) => ({ label: str(x && x.label), value: str(x && x.value) })).filter((x) => x.value),
    issuer: str(r.issuer), proviso: str(r.proviso),
    marks: {
      continued: marks.continued === true,
      page: str(marks.page),
      totals_seen: (Array.isArray(marks.totals_seen) ? marks.totals_seen : []).map(toAmount).filter((x) => x != null),
      dates_seen: (Array.isArray(marks.dates_seen) ? marks.dates_seen : []).map(toDate).filter(Boolean),
    },
    photos: Array.isArray(r.photos) ? r.photos.map((p) => ({ first_line: str(p && p.first_line), last_line: str(p && p.last_line) })) : [],
    unreadable: (Array.isArray(r.unreadable) ? r.unreadable : []).map((u) => ({ where: str(u && u.where), note: str(u && u.note) })).filter((u) => u.where || u.note),
  };
}

/** 品目の合計が、印字の小計・合計と合うか。いくつかの式を試し、どれかが合えば合格 */
export function checkSum(r) {
  const amounts = r.items.filter((it) => it.amount != null);
  if (!amounts.length) return { ok: null, why: 'no_items' };
  const sumAll = amounts.reduce((a, it) => a + it.amount, 0);                    // 値引きを引いたあと
  const sumItems = amounts.filter((it) => it.kind !== 'discount').reduce((a, it) => a + it.amount, 0); // 値引きの前
  const extTax = r.tax_lines.filter((t) => !t.included && t.tax != null).reduce((a, t) => a + t.tax, 0); // 外税の税額
  const tries = [];
  if (r.subtotal != null) { tries.push(['品目の合計＝小計', sumAll, r.subtotal, 1]); tries.push(['値引き前の合計＝小計', sumItems, r.subtotal, 1]); }
  if (r.total != null) {
    tries.push(['品目の合計＝合計', sumAll, r.total, 1]);
    if (extTax) tries.push(['品目の合計＋外税＝合計', sumAll + extTax, r.total, 2]);
  }
  if (!tries.length) return { ok: null, why: 'no_total', sum: sumAll };
  for (const [formula, got, want, tol] of tries) if (Math.abs(got - want) <= tol) return { ok: true, formula, sum: got, expected: want };
  // 合わない。小計（なければ合計）と比べて、足りないのか多いのかを出す
  const ref = r.subtotal != null ? r.subtotal : r.total - extTax;
  return { ok: false, why: sumAll < ref ? 'less' : 'more', sum: sumAll, expected: ref, diff: sumAll - ref };
}

/** 「1/2」のような印字から、続きの紙があるかを見る */
function pageSaysMore(page) {
  const m = String(page || '').normalize('NFKC').match(/(\d+)\s*[/／]\s*(\d+)/);
  return !!m && Number(m[1]) < Number(m[2]);
}

/**
 * 中身の判定。
 * @param {object} rawRead AIの答え
 * @param {{ complete?: boolean|null }} capture 撮るときに「紙として全体が撮れた」と分かっているか（cover.js）。分からなければ null
 * @returns {{
 *   box: 'pass'|'review'|'paper',        // そのまま通せる／見てほしい／紙が要る
 *   head: {ok:boolean, why?:string}, middle: {ok:boolean|null, why?:string, [k:string]: any}, tail: {ok:boolean, why?:string},
 *   continued: boolean, mixed: boolean, flags: string[], text: string, read: object,
 * }}
 */
export function judgeContent(rawRead, capture = {}) {
  const r = normalizeRead(rawRead);
  const flags = [];
  const simple = r.kind === 'handwritten' || r.kind === 'card_slip'; // 品目のない紙

  // 頭: 店名か登録番号があり、日付がある（手書きの領収書は、発行者と日付）
  const who = r.store.name || r.reg_no || (simple ? r.issuer : '');
  const head = who && r.date ? { ok: true } : { ok: false, why: !r.date ? 'no_date' : 'no_store' };
  if (r.reg_no_raw && !r.reg_no) flags.push('reg_no_broken'); // 13桁になっていない → そこだけ読み直す候補

  // 途中: お買上点数と、検算
  let middle;
  if (simple) middle = { ok: true, why: 'not_needed' };
  else {
    const sum = checkSum(r);
    const counted = r.items.filter((it) => it.kind === 'item').reduce((a, it) => a + (it.qty || 1), 0);
    const printed = r.item_count_printed;
    const countOk = printed == null ? null : counted === printed;
    middle = { ok: null, counted, printed, sum: sum.sum, expected: sum.expected, formula: sum.formula };
    if (countOk === false) { middle.ok = false; middle.why = counted < printed ? 'less' : 'more'; }
    else if (sum.ok === false) { middle.ok = false; middle.why = sum.why; middle.diff = sum.diff; }
    else if (sum.ok === true) middle.ok = true;
    else if (countOk === true) { middle.ok = true; middle.why = 'count_only'; }
    else { middle.ok = false; middle.why = sum.why; } // 品目がない・合計がない → 確かめられない
  }

  // おしり: 合計と、支払いの行がある（手書きの領収書は、金額と但し書き）
  // 支払いの行（お預り・お釣り）は読めているのに方法が決まらないときは、おしりは ✓ にして、「支払方法を選ぶ」の印を付ける
  let tail;
  const paySeen = r.payment.method !== 'unknown' || r.payment.tendered != null || r.payment.change != null;
  if (r.kind === 'handwritten') tail = r.total != null ? { ok: true } : { ok: false, why: 'no_total' };
  else tail = r.total != null && paySeen ? { ok: true } : { ok: false, why: r.total == null ? 'no_total' : 'no_payment' };
  if (r.kind !== 'handwritten' && tail.ok && r.payment.method === 'unknown') flags.push('payment_unknown');
  if (r.kind === 'handwritten' && !r.proviso) flags.push('no_proviso');
  if (r.payment.tendered != null && r.payment.change != null && r.total != null && r.payment.tendered - r.total !== r.payment.change) flags.push('cash_mismatch');
  const taxKnown = r.tax_lines.filter((t) => t.base != null);
  if (taxKnown.length && r.total != null) {
    const sumBase = taxKnown.reduce((a, t) => a + t.base + (t.included ? 0 : t.tax || 0), 0);
    if (Math.abs(sumBase - r.total) > 2) flags.push('tax_mismatch');
  }

  const continued = r.marks.continued || pageSaysMore(r.marks.page);
  const mixed = new Set(r.marks.totals_seen).size > 1 || new Set(r.marks.dates_seen).size > 1;
  if (r.unreadable.length) flags.push('unreadable');

  // 箱を決める
  const failed = !head.ok || middle.ok === false || !tail.ok;
  let box = 'pass';
  if (continued) box = 'paper';
  else if (failed && capture.complete !== true) box = 'paper'; // 紙として全体が撮れたか分からない → 紙を見て撮り足す
  else if (failed || mixed || flags.length) box = 'review';     // 全体は撮れている → 画面の写真を見て直せる

  const mark = (ok) => (ok ? '✓' : '✗');
  let mid = mark(middle.ok);
  if (!simple) {
    const parts = [];
    if (middle.printed != null) parts.push(`${middle.printed}点中${middle.counted}点`);
    if (middle.ok === true) parts.push(middle.why === 'count_only' ? '点数のみ' : '検算OK');
    else parts.push({ less: '途中が抜けているかも', more: '同じ行を二重に数えたかも', no_items: '品目なし', no_total: '合計なし' }[middle.why] || '検算が合わない');
    mid += `（${parts.join('・')}）`;
  }
  let text = `頭 ${mark(head.ok)}・途中 ${mid}・おしり ${mark(tail.ok)}`;
  if (continued) text += '・別の紙に続きがあります';
  if (mixed) text += '・2件が混ざっているかも';
  return { box, head, middle, tail, continued, mixed, flags, text, read: r };
}
