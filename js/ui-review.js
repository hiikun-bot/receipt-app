// 撮っている途中に、撮れた写真を大きく見て、間違えたものを消す画面。右はしの小さな絵をタップすると開く。
// 開いている間は、撮る側（ui-capture.js）がカメラを止めておく。
import * as store from './store.js';
import { removePhoto, removeReceipt } from './outbox.js';
import { $, html, ask } from './util.js';

const SHOW = 12; // さかのぼって見せる件の数（それより前は、束の画面で消せる）

/**
 * @param {object} o
 * @param {number} o.bundleId
 * @param {() => number[]} o.draftIds いま撮っている件の写真（まだ件になっていない）
 * @param {((photoId: number) => Promise<boolean>)|null} o.dropDraft いま撮っている件から、1枚消す。null なら、1枚ずつは消せない
 * @param {(receiptId: number) => void} o.onReceiptGone 件が無くなったとき
 * @returns {{ done: Promise<void>, close: () => void }}
 */
export function openReview({ bundleId, draftIds, dropDraft, onReceiptGone }) {
  const urls = [];
  let list = [], at = 0, finish = null, working = false;
  const done = new Promise((r) => { finish = r; });
  const box = html(`
    <div class="viewer review" role="dialog" aria-modal="true" aria-label="撮れた写真">
      <div class="viewer-bar"><b class="review-title"></b><button type="button" class="viewer-close">カメラに戻る</button></div>
      <div class="viewer-body"><img alt=""><p class="review-none" hidden>写真は、ありません</p></div>
      <div class="review-film"></div>
      <div class="review-btns">
        <button type="button" class="btn danger" data-do="photo">この写真を消す</button>
        <button type="button" class="btn danger" data-do="receipt">この件を全部消す</button>
      </div>
    </div>`);
  const close = () => { if (!finish) return; box.remove(); for (const u of urls) URL.revokeObjectURL(u); const f = finish; finish = null; f(); };
  const urlOf = async (p, kinds) => {
    for (const k of kinds) { const b = (p.kinds || []).includes(k) && await store.getBlob(store.photoKey(p.id, k)); if (b) { const u = URL.createObjectURL(new Blob([b.bytes], { type: b.type })); urls.push(u); return u; } }
    return '';
  };

  async function load(keep = null) {
    const [photos, receipts] = await Promise.all([store.listPhotos(bundleId), store.listReceipts(bundleId)]);
    const byId = new Map(photos.map((p) => [p.id, p])), draft = draftIds();
    const pick = (ids, receipt) => ids.map((id, i) => ({ photo: byId.get(id), receipt, i, n: ids.length })).filter((x) => x.photo);
    list = [...pick(draft, null), ...receipts.slice(-SHOW).reverse().flatMap((r) => pick(r.photoIds || [], r))];
    at = keep != null ? Math.min(keep, Math.max(0, list.length - 1)) : Math.max(0, (draft.length || (list[0] ? list[0].n : 1)) - 1); // はじめは、いちばん新しい1枚
    const film = $('.review-film', box);
    film.innerHTML = '';
    let last;
    list.forEach((x, k) => {
      if (last !== x.receipt) { last = x.receipt; const t = document.createElement('span'); t.className = 'review-sep'; t.textContent = x.receipt ? `${x.receipt.seq}件目` : 'いま'; film.appendChild(t); }
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.at = k; b.setAttribute('aria-label', '写真を見る');
      film.appendChild(b);
      urlOf(x.photo, ['small', 'clean', 'rect', 'full']).then((u) => { if (u && finish) { const img = new Image(); img.alt = ''; img.src = u; b.appendChild(img); } });
    });
    show();
  }
  async function show() {
    const x = list[at], img = $('.viewer-body img', box);
    $('.review-none', box).hidden = !!x;
    img.hidden = !x;
    $('[data-do="photo"]', box).hidden = !x || (!x.receipt && !dropDraft) || (!!x.receipt && x.n === 1);
    $('[data-do="receipt"]', box).hidden = !x || !x.receipt;
    $('.review-title', box).textContent = x ? `${x.receipt ? `${x.receipt.seq}件目` : 'いま撮っている分'}　${x.i + 1}/${x.n}枚` : '';
    for (const b of box.querySelectorAll('[data-at]')) { const on = Number(b.dataset.at) === at; b.classList.toggle('on', on); if (on) b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    if (!x) return;
    const u = await urlOf(x.photo, ['full', 'clean', 'rect']);
    if (list[at] === x) img.src = u;
  }
  box.addEventListener('click', async (ev) => {
    if (ev.target.closest('.viewer-close')) { close(); return; }
    const t = ev.target.closest('[data-at]');
    if (t) { at = Number(t.dataset.at); show(); return; }
    const b = ev.target.closest('[data-do]'), x = list[at];
    if (!b || !x || working) return;
    working = true;
    try {
      const whole = b.dataset.do === 'receipt';
      const v = await ask({ title: whole ? `${x.receipt.seq}件目を、全部消しますか？` : 'この写真を消しますか？', body: `${whole ? `写真 ${x.n}枚を消します。` : ''}元に戻せません。`, buttons: [{ label: '消す', value: 'yes', kind: 'danger' }, { label: 'やめる', value: 'no' }] });
      if (v !== 'yes' || !finish) return;
      if (whole) { await removeReceipt(x.receipt); onReceiptGone(x.receipt.id); } else if (x.receipt) await removePhoto(x.receipt, x.photo.id); else await dropDraft(x.photo.id);
      await load(at);
    } finally { working = false; }
  });
  document.body.appendChild(box);
  load();
  return { done, close };
}
