// 重複を止める（設計メモ 7章の段2・段3）。読み取った2件が、同じレシートかどうかを比べる。画面なしで動く。
//   same      … 確実に同じ（登録番号＋日付＋時刻＋合計＋レシート番号が同じ）。2件目は登録しない
//   maybe     … あやしい（同じ日・同じ金額で、店も同じか、分からない）。「重複かも」の箱へ
//   different … 別のもの

import { normalizeRead } from './verdict.js';

/** 確実な一致のキー。登録番号・日付・合計・レシート番号のどれかが欠けていれば null（確実とは言えない） */
export function sureKey(read) {
  const r = read && read.store ? read : normalizeRead(read);
  if (!r.reg_no || !r.date || r.total == null || !r.receipt_no) return null;
  const no = r.receipt_no.normalize('NFKC').replace(/[\s#№-]/g, '').toUpperCase();
  if (!no) return null;
  return [r.reg_no, r.date, r.time || '', r.total, no].join('|');
}

/** 店名を比べやすくする（空白・記号・「株式会社」などを取る） */
export function normStore(name) {
  return String(name || '').normalize('NFKC').toLowerCase()
    .replace(/株式会社|有限会社|合同会社|\(株\)|\(有\)|㈱|㈲/g, '')
    .replace(/[\s\u3000・･\-ー－—_.,、。'"()（）［］\[\]]/g, '');
}

/** 2つの文字列の近さ（0〜1）。2文字ずつに切って、重なりを見る */
export function similarity(a, b) {
  a = normStore(a); b = normStore(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a))) return 0.9;
  const grams = (s) => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
  const ga = grams(a), gb = grams(b);
  let inter = 0, na = 0, nb = 0;
  for (const [g, c] of ga) { na += c; if (gb.has(g)) inter += Math.min(c, gb.get(g)); }
  for (const c of gb.values()) nb += c;
  return na + nb ? (2 * inter) / (na + nb) : 0;
}

const minutes = (t) => { const m = /^(\d{2}):(\d{2})$/.exec(t || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

/**
 * 2件を比べる。
 * @returns {{ result: 'same'|'maybe'|'different', why: string }}
 */
export function compare(readA, readB) {
  const a = readA && readA.store ? readA : normalizeRead(readA);
  const b = readB && readB.store ? readB : normalizeRead(readB);
  const ka = sureKey(a), kb = sureKey(b);
  if (ka && kb && ka === kb) return { result: 'same', why: 'sure_key' };
  if (!a.date || !b.date || a.total == null || b.total == null) return { result: 'different', why: 'not_enough' };
  if (a.date !== b.date) return { result: 'different', why: 'date' };
  if (a.total !== b.total) return { result: 'different', why: 'total' };
  // ここから先は、同じ日・同じ金額
  if (a.reg_no && b.reg_no && a.reg_no !== b.reg_no) return { result: 'different', why: 'reg_no' };
  const sameKind = a.kind === b.kind;
  if (sameKind && a.receipt_no && b.receipt_no && a.receipt_no !== b.receipt_no) return { result: 'different', why: 'receipt_no' };
  const ta = minutes(a.time), tb = minutes(b.time);
  if (sameKind && ta != null && tb != null && Math.abs(ta - tb) > 2) return { result: 'different', why: 'time' };
  if (a.reg_no && b.reg_no) return { result: 'maybe', why: 'same_reg_no' };
  if (a.store.name && b.store.name) {
    const s = similarity(a.store.name, b.store.name);
    return s >= 0.5 ? { result: 'maybe', why: 'same_store' } : { result: 'different', why: 'store' };
  }
  return { result: 'maybe', why: 'store_unknown' }; // 片方の店名が読めていない → 人が見る
}

/**
 * 新しい1件を、これまでの分と比べる。
 * @returns {{ same: object|null, maybe: object[] }}  same は確実に同じ1件（あれば登録しない）。maybe は「重複かも」の相手
 */
export function findDuplicates(read, existing) {
  const r = read && read.store ? read : normalizeRead(read);
  const out = { same: null, maybe: [] };
  for (const e of existing || []) {
    const c = compare(r, e.read || e);
    if (c.result === 'same' && !out.same) out.same = e;
    else if (c.result === 'maybe') out.maybe.push(e);
  }
  return out;
}
