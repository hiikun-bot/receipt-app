// ホーム。撮りはじめる・束の一覧・設定。
import { APP_NAME, APP_VERSION } from '../config.js';
import * as store from './store.js';
import { unlockSound, setSoundEnabled, setSpeakEnabled, unlockSpeech } from './feedback.js';
import { getAddress, setAddress, cleanAddress, hello } from './mac.js';
import { watch, jobOf, isSending, jobText, cancelAll } from './outbox.js';
import { $, html, esc, fmtDateTime, fmtBytes, isStandalone, isIos } from './util.js';

const SETTING_ROWS = [
  ['sound', '合図の音を鳴らす', '済みの袋＝ピッ、待ち置き＝ピポッ、目視の袋＝ブブッ'],
  ['speak', '何月かを、声で読み上げる', '撮る画面の上の「声」でも、切り替えられます。Mac とつないだときだけ'],
  ['sweep', 'なぞり撮り', '手に持ってかざすだけで撮ります。長いレシートは、ゆっくりずらします。切ると、前の撮り方に戻ります'],
];
const TEST_ROWS = [
  ['diag', '撮る画面に、調べるための字を出す', 'うまく撮れないとき、画面の写しで理由を調べるため'],
  ['keepFull', '元のコマも残す', '切り取る前の写真（容量を使います）'],
  ['keepRejected', '受け入れなかったコマも残す', '「もう一度」になった理由を、あとで調べるため（小さな写し）'],
  ['keepLooks', 'かざしている間の動きを記録する', '自動で撮る合図の数字を、実物に合わせるため（数字だけ）'],
  ['keepHover', 'かざしている間のコマも残す', 'なかなか撮れないとき、理由をあとで調べるため（小さな写し。1秒に1〜2枚）'],
];
const settingRow = (settings) => ([key, label, sub]) => `
  <label class="switch-row">
    <input type="checkbox" data-setting="${key}" ${settings[key] ? 'checked' : ''}>
    <span><b>${esc(label)}</b><small>${esc(sub)}</small></span>
  </label>`;

// 撮り方の3つの絵（かざす → ずらす → どける）
const PAPER = (x, y, h) => `<rect x="${x}" y="${y}" width="26" height="${h}" rx="2" class="p"/>${Array.from({ length: Math.floor((h - 8) / 7) }, (_, k) => `<path d="M${x + 5} ${y + 8 + k * 7}h${k % 3 === 1 ? 10 : 16}" class="l"/>`).join('')}`;
const HOW = [
  ['かざす', `${PAPER(27, 14, 44)}<rect x="19" y="6" width="42" height="60" rx="7" class="f"/>`],
  ['ずらす', `${PAPER(20, 4, 64)}<path d="M62 20v30m-7-8 7 8 7-8" class="a"/>`],
  ['どける', `<g transform="rotate(14 52 36)">${PAPER(44, 12, 44)}</g><path d="m9 37 8 8 14-17" class="a"/>`],
];

function bagLine(c) {
  return `<span class="bag done">済 <b>${c.done}</b></span><span class="bag wait">待ち <b>${c.wait}</b></span><span class="bag manual">目視 <b>${c.manual}</b></span>`;
}

/** Mac へ送ったか。直接送って、Mac から「届いた」の返事が来たときだけ「届いた」と書く。AirDrop では、届いたかどうかがスマホに返ってこないので、「送り済み」とは書かない（版 0.3.0 から記録。それより前の束には出さない） */
const sentTag = (b) => (isSending(jobOf(b.id)) ? `<span class="sent now">${esc(jobText(jobOf(b.id)))}</span>` : b.macAt && b.unsent ? `<span class="sent not">あとから撮った ${b.unsent}件は、まだ送っていない</span>` : b.macAt ? '<span class="sent ok">✓ Mac に届いた</span>' : b.sentAt ? '<span class="sent">共有の画面で送った（届いたかは未確認）</span>' : b.sentAt === null ? '<span class="sent not">まだ送っていない</span>' : '');

export async function mountHome(root) {
  // 撮っている途中でアプリが閉じたときの写真を、先に拾う（件に結ばれていない写真を、目視の袋の1件にまとめる）
  const openNow = await store.findOpenBundle();
  if (openNow) await store.recoverOrphans(openNow.id).catch(() => 0);
  const [all, settings, use, mac] = await Promise.all([store.listBundles(), store.getSettings(), store.usage(), getAddress()]);
  setSpeakEnabled(settings.speak);
  setSoundEnabled(settings.sound);
  const open = all.find((b) => !b.endedAt) || null;
  // 「撮りはじめる」を押しただけで、まだ1件も無い束は、一覧に出さない（次に撮るとき、その束を使う）
  const bundles = all.filter((b) => b.endedAt || b.counts.total > 0);
  const startLabel = open && open.counts.total > 0 ? `束 ${open.no} の続きを撮る` : '撮りはじめる';
  const showInstall = isIos() && !isStandalone();

  root.innerHTML = '';
  const page = html(`
    <section class="page home">
      <header class="page-head">
        <h1>${esc(APP_NAME)}</h1>
        <span class="tag" data-ver>試し撮り版 ${esc(String(APP_VERSION).split('（')[0])}</span>
      </header>

      <a class="btn main big" href="#/capture" data-start>${esc(startLabel)}</a>

      <ol class="how" aria-label="撮り方">
        ${HOW.map(([t, svg]) => `<li><svg viewBox="0 0 80 72" aria-hidden="true">${svg}</svg><b>${t}</b></li>`).join('')}
      </ol>
      <p class="hint">短いレシートは、かざすだけです。机に置いても、手に持っても撮れます。</p>

      ${showInstall ? `
      <div class="card install">
        <p><b>ホーム画面に置くと、アプリのように開けます。</b></p>
        <p>Safari の共有ボタン（四角から矢印が出ている形）→「ホーム画面に追加」。</p>
        <p>置いたあとは、いつもホーム画面のアイコンから開いてください。Safari で開いたときの写真とは、別々に保存されます。</p>
      </div>` : ''}

      <form class="card mac-card" ${mac ? 'hidden' : ''}>
        <p><b>Mac とつなぐ（最初の1回だけ）</b></p>
        <p class="sub">撮り終わったときに「12月」と大きく出て、束も、押すだけで Mac に届きます。写真が届くのは、ここに入れた、ご自分の Mac だけです。</p>
        <input type="text" name="mac" inputmode="url" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="ここに、Mac の住所を貼り付け" aria-label="Mac の住所">
        <button type="submit" class="btn main">つなぐ</button>
        <p class="mac-state" role="status"></p>
      </form>

      <h2>撮った束</h2>
      <ul class="bundle-list">
        ${bundles.length ? bundles.map((b) => `
          <li>
            <a class="card bundle" href="#/bundle/${b.id}">
              <span class="bundle-no">束 ${b.no}</span>
              <span class="bundle-when">${esc(fmtDateTime(b.startedAt))}${b.endedAt ? '' : '・撮っている途中'}</span>
              <span class="bags">${bagLine(b.counts)}</span><span class="sent-slot" data-sent="${b.id}">${sentTag(b)}</span>
            </a>
          </li>`).join('') : '<li class="empty">まだありません</li>'}
      </ul>

      <details class="card settings">
        <summary>設定</summary>
        ${SETTING_ROWS.map(settingRow(settings)).join('')}
        ${mac ? `<div class="mac-row"><span><b>つないだ Mac</b><small class="mac-now">確かめています…</small></span><button type="button" class="btn small" data-mac-off>切る</button></div>` : ''}
        <p class="sub">調べもの用</p>
        ${TEST_ROWS.map(settingRow(settings)).join('')}
      </details>

      <footer class="page-foot">
        <p>版 ${esc(APP_VERSION)}</p>
        <p>${mac ? '写真は、このスマホと、つないだご自分の Mac にだけあります。' : '写真は、このスマホの中だけにあります。'}</p>
        <p>${use.used != null ? `このスマホで使っている大きさ：${esc(fmtBytes(use.used))}${use.quota ? `（使える大きさ ${esc(fmtBytes(use.quota))}）` : ''}` : ''}</p>
      </footer>
    </section>`);
  root.appendChild(page);

  // iPhone は、指で押したあとでないと音を出せない。撮りはじめるボタンで、音を出せるようにしておく
  $('[data-start]', page).addEventListener('click', () => { unlockSound(); unlockSpeech(); store.askPersist(); });
  page.addEventListener('change', async (ev) => {
    const input = ev.target.closest('[data-setting]');
    if (!input) return;
    const next = await store.saveSettings({ [input.dataset.setting]: input.checked });
    setSoundEnabled(next.sound);
    setSpeakEnabled(next.speak); unlockSpeech();
  });

  const form = $('.mac-card', page), state = $('.mac-state', page);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const address = cleanAddress(form.elements.mac.value);
    if (!address) { state.textContent = '住所の形が違います。もう一度、貼り付けてください。'; return; }
    state.textContent = 'つないでいます…';
    if (!(await hello(address, 10000))) { state.textContent = 'つながりません。iPhone の Tailscale が入っているか、Mac の電源が入っているか、見てください。'; return; }
    await setAddress(address);
    state.textContent = '✓ つながりました';
    if (page.isConnected) setTimeout(() => { if (page.isConnected) mountHome(root); }, 1200);
  });
  if (mac) {
    hello(mac).then((on) => { const el = $('.mac-now', page); if (el) el.textContent = on ? '✓ つながっています' : 'いまは、つながっていません（Mac の電源と、iPhone の Tailscale を見てください）'; });
    $('[data-mac-off]', page).addEventListener('click', async () => { await setAddress(null); await cancelAll(); if (page.isConnected) mountHome(root); });
  }

  // 送っている束の様子（送るのは outbox.js。この画面を離れても続く）
  const unwatch = watch(async (job) => {
    const slot = $(`[data-sent="${job.id}"]`, page);
    if (!slot) return;
    const b = isSending(job) ? { id: job.id } : (await store.listBundles()).find((x) => x.id === job.id);
    if (b) slot.innerHTML = sentTag(b);
  });
  return { unmount() { unwatch(); } };
}
