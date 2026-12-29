// 管理画面。Mac の中のレシート台帳（experiment/ledger-server.mjs）を、このアプリの中に出す。
// 中身は Mac から直接届く（このページや、置き場の GitHub は通らない）。住所は、つないだ Mac が教えてくれたものだけを使う。
import * as store from './store.js';
import { getAddress, ledgerOf } from './mac.js';
import { $, html, esc } from './util.js';

export async function mountManage(root) {
  const mac = await getAddress();
  let gone = false, shown = null;
  root.innerHTML = '';
  const page = html('<section class="manage"><div class="manage-say" role="status"></div></section>');
  root.appendChild(page);
  document.documentElement.classList.add('managing');
  const say = $('.manage-say', page);
  const drop = () => { const f = $('iframe', page); if (f) f.remove(); shown = null; };
  function open(address) {
    if (shown === address) return;
    drop();
    shown = address; say.hidden = true;
    const f = document.createElement('iframe');
    f.title = '管理画面'; f.referrerPolicy = 'no-referrer';
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-downloads allow-popups allow-popups-to-escape-sandbox');
    f.src = `${address}/`;
    page.appendChild(f);
  }
  function tell(title, text, button) {
    drop();
    say.hidden = false;
    say.innerHTML = `<div class="card note"><p><b>${esc(title)}</b></p><p>${esc(text)}</p></div>${button}`;
  }
  async function start() {
    if (!mac) { tell('まだ、Mac とつないでいません', '管理画面は、Mac の中にあります。「撮る」の画面で、Mac とつないでください。', '<a class="btn main" href="#/home">「撮る」へ</a>'); return; }
    const known = await store.getMeta('ledger'); // 前に開いた住所があれば、待たずに出す
    if (gone) return;
    if (known && known.mac === mac) open(known.address); else { say.hidden = false; say.innerHTML = '<p class="boot">開いています…</p>'; }
    const got = await ledgerOf(mac);
    if (gone) return;
    if (got.address) { await store.setMeta('ledger', { mac, address: got.address }); if (!gone) open(got.address); return; }
    tell(got.on ? 'Mac の管理画面が、まだ用意できていません' : 'Mac につながりません', got.on ? '少し待ってから、もう一度ためしてください。' : 'Mac の電源が入っているか、iPhone の Tailscale がオンかを見てください。', '<button type="button" class="btn main" data-again>もう一度ためす</button>');
  }
  page.addEventListener('click', (ev) => { if (ev.target.closest('[data-again]')) start(); });
  start().catch((e) => console.warn(e)); // 待たない（待っている間も、メニューで切りかえられるように）
  return { unmount() { gone = true; document.documentElement.classList.remove('managing'); page.remove(); } };
}
