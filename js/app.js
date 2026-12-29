// 入口。画面の切り替え（#/home・#/capture・#/bundle/番号・#/manage）と、電波がなくても開けるようにする係の登録。
import { mountHome } from './ui-home.js';
import { mountCapture } from './ui-capture.js';
import { mountBundle } from './ui-bundle.js';
import { mountManage } from './ui-manage.js';
import { getAddress, ledgerOf } from './mac.js';
import { resume } from './outbox.js';
import { esc } from './util.js';

const root = document.getElementById('app');
let current = null;   // いまの画面（unmount を持つ）
let navSeq = 0;
let endedBundleId = null; // 束を終えた直後だけ、まとめの画面に「おつかれさまでした」を出す

function showError(e) {
  console.error(e);
  root.innerHTML = `
    <section class="page">
      <div class="card note">
        <p><b>画面を開けませんでした。</b></p>
        <p>${esc((e && e.message) || String(e))}</p>
        <p>Safari の「プライベートブラウズ」では、写真を保存できません。ふつうのタブか、ホーム画面のアイコンから開いてください。</p>
      </div>
      <a class="btn main" href="#/home">もう一度ひらく</a>
    </section>`;
}

// 下のメニュー（撮る・管理）。撮っている間は出さない
const menu = document.getElementById('menu');
let askedAt = 0;
async function drawMenu(hash) {
  menu.hidden = hash.startsWith('#/capture');
  for (const a of menu.querySelectorAll('a')) { const on = a.dataset.menu === (hash.startsWith('#/manage') ? 'manage' : 'home'); a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  if (menu.hidden || Date.now() - askedAt < 15000) return;
  askedAt = Date.now();
  const mac = await getAddress(), got = mac ? await ledgerOf(mac) : {}, el = menu.querySelector('.menu-n');
  el.hidden = !got.check; el.textContent = got.check || ''; el.setAttribute('aria-label', got.check ? `目で見てほしい件 ${got.check}` : '');
}

async function route() {
  const mine = ++navSeq;
  const hash = location.hash || '#/home';
  if (current) { try { current.unmount(); } catch (e) { console.error(e); } current = null; }
  window.scrollTo(0, 0);
  drawMenu(hash).catch((e) => console.warn(e));
  try {
    let next;
    const m = hash.match(/^#\/bundle\/(\d+)/);
    if (hash.startsWith('#/capture')) {
      next = await mountCapture(root, {
        onDone(bundle) {
          current = null; // 撮る画面は、自分で片づけてから呼んでくる
          if (bundle) { endedBundleId = bundle.id; location.hash = `#/bundle/${bundle.id}`; } else location.hash = '#/home';
        },
      });
    } else if (m) {
      const id = Number(m[1]);
      next = await mountBundle(root, { id, justEnded: endedBundleId === id });
      endedBundleId = null;
    } else if (hash.startsWith('#/manage')) {
      next = await mountManage(root);
    } else {
      next = await mountHome(root);
    }
    if (mine !== navSeq) { try { next.unmount(); } catch (e) { /* 無視 */ } return; } // 開いている間に、別の画面へ移った
    current = next;
  } catch (e) {
    if (mine === navSeq) showError(e);
  }
}

window.addEventListener('hashchange', route);
route();
resume().catch((e) => console.error(e)); // 前に「Mac へ送る」を押して、まだ届いていない束の続き

// 電波がなくても開けるようにする係（Service Worker）。手元のテスト（?nosw）では入れない
if ('serviceWorker' in navigator && !/[?&]nosw\b/.test(location.search)) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
}
