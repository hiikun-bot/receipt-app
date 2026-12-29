// 画面の小さな道具。

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 文字を、HTML に入れても安全な形にする */
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * HTML の文字から、部品を1つ作る（ひな形 <template> を使う）。
 * ※ カメラの映像を出す <video> は、この関数で作らない。ひな形の中で生まれた <video> は、iOS 27 で映像が映らない
 *   （WebKit の不具合 323213）。document.createElement('video') で作る（ui-capture.js の makeVideo）。
 */
export function html(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstElementChild;
}

const JST = { timeZone: 'Asia/Tokyo' };

/** 日時（日本時間）。例: 12/27 21:40 */
export function fmtDateTime(ms) {
  if (!ms) return '';
  return new Intl.DateTimeFormat('ja-JP', { ...JST, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
}

/** 時刻（日本時間）。例: 21:40 */
export function fmtTime(ms) {
  if (!ms) return '';
  return new Intl.DateTimeFormat('ja-JP', { ...JST, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
}

/** ファイル名に使う日時（日本時間）。例: 20261227-2140 */
export function stampJst(ms = Date.now()) {
  const p = new Intl.DateTimeFormat('ja-JP', { ...JST, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ms));
  const v = (t) => (p.find((x) => x.type === t) || {}).value || '';
  return `${v('year')}${v('month')}${v('day')}-${v('hour')}${v('minute')}`;
}

/** 大きさ。例: 1.2MB */
export function fmtBytes(n) {
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)}MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1)}GB`;
}

let toastTimer = null;
/** 画面の下に、短いお知らせを出す */
export function toast(text, kind = 'info', ms = 2600) {
  let box = $('#toast');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toast';
    box.setAttribute('role', 'status');
    document.body.appendChild(box);
  }
  box.textContent = text;
  box.dataset.kind = kind;
  box.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('on'), ms);
}

/**
 * たずねる箱を出す。押されたボタンの値を返す。
 * @param {{ title: string, body?: string, buttons: Array<{ label: string, value: string, kind?: 'main'|'danger'|'plain' }> }} o
 */
export function ask({ title, body = '', buttons }) {
  return new Promise((resolve) => {
    const wrap = html(`
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-card">
          <h2>${esc(title)}</h2>
          ${body ? `<p>${esc(body).replace(/\n/g, '<br>')}</p>` : ''}
          <div class="modal-btns"></div>
        </div>
      </div>`);
    const row = $('.modal-btns', wrap);
    for (const b of buttons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn ${b.kind || 'plain'}`;
      btn.textContent = b.label;
      btn.addEventListener('click', () => { wrap.remove(); resolve(b.value); });
      row.appendChild(btn);
    }
    document.body.appendChild(wrap);
  });
}

/** ホーム画面に置いたアプリとして開いているか */
export function isStandalone() {
  return window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
}

/** iPhone / iPad か（iPad は Mac と名乗ることがあるので、指でさわれるかも見る） */
export function isIos() {
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
}
