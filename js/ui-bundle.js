// 束の中身。束の番号（封筒に書く）・袋ごとの件数・件の一覧・写真を見る・Mac へ送る・消す。
import * as store from './store.js';
import { buildBundleZip, canShareFile, shareFile, downloadFile } from './export.js';
import { REASON_TEXT } from './receipt/quality.js';
import { getAddress } from './mac.js';
import { send, cancel, removeReceipt, watch, jobOf, isSending, jobText } from './outbox.js';
import { $, html, esc, fmtDateTime, fmtTime, fmtBytes, toast, ask } from './util.js';

const BAG_LABEL = { done: '済みの袋', wait: '待ち置き', manual: '目視の袋' };
const BAG_ICON = { done: '✅', wait: '⏳', manual: '🟧' };
const PREPARE_MAX = 200e6; // これより大きい束は、先にまとめておかない（スマホのメモリを使いすぎない）
const WHY = { ...REASON_TEXT, by_hand: '「目視にする」を押した', interrupted: '撮っている途中で、アプリが閉じた', end_covered: '紙のはしが隠れていた' };

/** 件のひとこと（なぜその袋か） */
function receiptNote(r) {
  const notes = [];
  if (r.bag === 'manual') notes.push(...(r.reasons || []).map((k) => WHY[k] || k));
  if (r.bag === 'wait') {
    if ((r.photoIds || []).length > 1) notes.push('重ねて撮った');
    if (r.endByHand) notes.push('「このレシートは終わり」で閉じた');
    if ((r.shots || []).some((s) => s.joinedByHand)) notes.push('つなぎ目を手で決めた');
  }
  if (r.bag === 'done' && (r.shots || []).some((s) => s.okByHand)) notes.push('字が薄い所があるが、読めると判断した');
  return notes.join('・');
}

export async function mountBundle(root, { id, justEnded = false }) {
  const urls = [];
  const objectUrl = (b) => { const u = URL.createObjectURL(new Blob([b.bytes], { type: b.type })); urls.push(u); return u; };
  let alive = true;
  let unwatch = () => {};
  let ready = null; // 先にまとめておいた束。「Mac へ送る」を押した、その場で共有の画面を開ける

  async function render() {
    const bundle = await store.getBundle(id);
    root.innerHTML = '';
    if (!bundle) {
      root.appendChild(html('<section class="page"><p class="empty">この束は、見つかりません。</p><a class="btn" href="#/home">ホームへ</a></section>'));
      return;
    }
    const [receipts, photos, mac] = await Promise.all([store.listReceipts(id), store.listPhotos(id), getAddress()]);
    const counts = store.countBags(receipts), unsent = store.countUnsent(bundle, receipts);
    const photoOf = new Map(photos.map((p) => [p.id, p]));
    const bytes = photos.reduce((n, p) => n + Object.values(p.sizes || {}).reduce((a, b) => a + b, 0), 0);

    const page = html(`
      <section class="page bundle-page">
        <header class="page-head">
          <a class="back" href="#/home" aria-label="ホームへ戻る">‹ ホーム</a>
        </header>
        ${justEnded ? '<p class="done-line">おつかれさまでした。束を閉じました。</p>' : ''}
        <div class="card bundle-card">
          <p class="bundle-big">束 <b>${bundle.no}</b></p>
          <p class="hint">撮った順に重ねて袋に入れ、この番号を書いてください。</p>
          <p class="bags big">
            <span class="bag done">済 <b>${counts.done}</b></span>
            <span class="bag wait">待ち <b>${counts.wait}</b></span>
            <span class="bag manual">目視 <b>${counts.manual}</b></span>
          </p>
          <p class="sub">${esc(fmtDateTime(bundle.startedAt))} 〜 ${bundle.endedAt ? esc(fmtTime(bundle.endedAt)) : '撮っている途中'}・${counts.total}件・写真 ${photos.length}枚・${esc(fmtBytes(bytes))}</p>
          ${counts.wait ? '<p class="sub">「待ち」の件は、Mac で文字を読んで確かめます。</p>' : ''}
        </div>

        <div class="btn-row send-row">
          ${bundle.endedAt ? '' : '<a class="btn main" href="#/capture">続きを撮る</a>'}
          <button type="button" class="btn ${bundle.endedAt ? 'main' : ''}" data-act="send" ${photos.length ? '' : 'disabled'}>${bundle.macAt && !unsent ? 'もう一度 Mac へ送る' : 'Mac へ送る'}</button>
        </div>
        ${mac && photos.length ? '<button type="button" class="btn plain other-way" data-act="share">AirDrop など、ほかの方法で送る</button>' : ''}
        <p class="sub send-line" role="status">${bundle.macAt ? `✓ ${esc(fmtDateTime(bundle.macAt))} に、Mac に届きました${unsent ? `。そのあとに撮った ${unsent}件は、まだ送っていません` : ''}` : bundle.sentAt ? `${esc(fmtDateTime(bundle.sentAt))} に、共有の画面で送りました（届いたかは未確認）` : ''}</p>

        <h2>件の一覧</h2>
        <ul class="receipt-list">
          ${receipts.length ? receipts.map((r) => `
            <li class="card receipt" data-receipt="${r.id}">
              <div class="receipt-head">
                <span class="receipt-no">${r.seq}件目</span>
                <span class="bag ${r.bag}">${BAG_ICON[r.bag] || ''} ${esc(BAG_LABEL[r.bag] || r.bag)}</span>
                ${r.month ? `<b class="receipt-month">${r.month}月</b>` : ''}<span class="sub">${(r.photoIds || []).length}枚・${esc(fmtTime(r.finishedAt))}</span>
                <button type="button" class="receipt-del" data-del="${r.id}" aria-label="${r.seq}件目を消す">消す</button>
              </div>
              ${receiptNote(r) ? `<p class="sub">${esc(receiptNote(r))}</p>` : ''}
              <div class="thumbs">${(r.photoIds || []).map((pid) => `<button type="button" class="thumb" data-photo="${pid}" aria-label="写真を大きく見る"></button>`).join('')}</div>
            </li>`).join('') : '<li class="empty">まだ1件もありません</li>'}
        </ul>

        <div class="danger-zone">
          <button type="button" class="btn danger" data-act="delete">この束を消す</button>
          <p class="sub">写真と記録を、このスマホから消します。Mac へ送ったあとに押してください。</p>
        </div>
      </section>`);
    root.appendChild(page);

    // 撮り終わった束は、先にまとめておく。まとめ終わる前に押したときは、いままでどおり、まとめる箱を出す
    const line = $('.send-line', page);
    ready = null;
    const sendBtn = $('[data-act="send"]', page);
    const showJob = (job) => {
      if (job.id !== bundle.id) return;
      line.textContent = isSending(job) && job.state !== 'retry' ? `${jobText(job)}\nほかの画面へ移っても続きます` : jobText(job);
      if (job.state === 'ok') { line.dataset.ok = 'yes'; bundle.macAt = Date.now(); sendBtn.textContent = 'もう一度 Mac へ送る'; } else delete line.dataset.ok;
      sendBtn.disabled = isSending(job) && job.state !== 'retry';
    };
    unwatch(); unwatch = watch(showJob);
    const now = jobOf(bundle.id);
    if (isSending(now) || (now && now.state === 'ng')) showJob(now);
    else if (bundle.endedAt && !bundle.sentAt && !bundle.macAt && photos.length && bytes <= PREPARE_MAX) {
      line.textContent = '送る準備をしています…';
      buildBundleZip(bundle.id).then((made) => {
        if (!alive || !page.isConnected || jobOf(bundle.id)) return;
        const direct = canShareFile(made.file);
        ready = { made };
        line.textContent = mac ? `準備できました（${fmtBytes(made.size)}）` : direct ? `準備できました（${fmtBytes(made.size)}）。押したら、AirDrop で Mac を選んでください` : `準備できました（${fmtBytes(made.size)}）`;
      }).catch((e) => { console.warn(e); if (page.isConnected && !jobOf(bundle.id)) line.textContent = ''; });
    }

    // 写真の小さな絵（補正後。無ければ補正前）を、順に入れる
    (async () => {
      for (const el of page.querySelectorAll('[data-photo]')) {
        if (!alive) return;
        const p = photoOf.get(Number(el.dataset.photo));
        if (!p) continue;
        const kind = p.sweep && (p.kinds || []).includes('full') ? 'full' : (p.kinds || []).includes('clean') ? 'clean' : 'rect';
        const b = await store.getBlob(store.photoKey(p.id, kind));
        if (!b || !alive) continue;
        const img = new Image();
        img.alt = '';
        img.src = objectUrl(b);
        el.appendChild(img);
      }
    })();

    page.addEventListener('click', async (ev) => {
      const ph = ev.target.closest('[data-photo]');
      if (ph) { openViewer(photoOf.get(Number(ph.dataset.photo)), receipts); return; }
      const del = ev.target.closest('[data-del]');
      if (del) {
        const r = receipts.find((x) => x.id === Number(del.dataset.del));
        const v = await ask({
          title: `${r.seq}件目を消しますか？`,
          body: `写真 ${(r.photoIds || []).length}枚を、このスマホから消します。元に戻せません。${bundle.macAt || isSending(jobOf(bundle.id)) ? '\nMac の台帳からも外します（Mac の台帳の画面で、戻せます）。' : ''}`,
          buttons: [{ label: '消す', value: 'yes', kind: 'danger' }, { label: 'やめる', value: 'no' }],
        });
        if (v !== 'yes' || !alive) return;
        await removeReceipt(r);
        toast(`${r.seq}件目を消しました`);
        const y = window.scrollY;
        if (alive) { await render(); window.scrollTo(0, y); }
        return;
      }
      const b = ev.target.closest('[data-act]');
      if (!b || b.disabled) return;
      if (b.dataset.act === 'send' && mac) { b.disabled = true; await send(bundle.id, ready && ready.made); return; }
      if (b.dataset.act === 'send' || b.dataset.act === 'share') {
        if (!ready || !canShareFile(ready.made.file)) { openSend(bundle); return; }
        // iPhone は、指で押したその場でしか、共有の画面を開かせない。ここで待たない
        try {
          if (await shareFile(ready.made.file, `レシート帳 束${bundle.no}`) === 'shared') { await markSent(bundle); line.textContent = '共有の画面で送りました。Mac の「ダウンロード」に届いているか、見てください'; }
        } catch (e) { console.warn(e); openSend(bundle, true); }
        return;
      }
      if (b.dataset.act === 'delete') {
        const v = await ask({
          title: `束 ${bundle.no} を消しますか？`,
          body: `${isSending(jobOf(bundle.id)) ? 'いま、Mac へ送っている途中です。消すと、届きません。\n' : bundle.macAt && unsent ? `あとから撮った ${unsent}件は、まだ Mac へ送っていません。\n` : bundle.macAt ? 'Mac には、届いています。\n' : bundle.sentAt ? 'Mac に届いているか、先に見てください。\n' : 'まだ Mac へ送っていません。\n'}写真 ${photos.length}枚と記録を、このスマホから消します。元に戻せません。`,
          buttons: [{ label: '消す', value: 'yes', kind: 'danger' }, { label: 'やめる', value: 'no' }],
        });
        if (v !== 'yes') return;
        cancel(bundle.id);
        await store.deleteBundle(bundle.id);
        toast(`束 ${bundle.no} を消しました`);
        location.hash = '#/home';
      }
    });
  }

  /** 写真を大きく見る（補正後と補正前を切り替えられる） */
  async function openViewer(photo, receipts) {
    if (!photo) return;
    const kinds = (photo.sweep ? ['full', 'clean', 'rect'] : ['clean', 'rect', 'full']).filter((k) => (photo.kinds || []).includes(k));
    const label = { clean: '補正後', rect: '補正前', full: '元のコマ' };
    const rec = receipts.find((r) => (r.photoIds || []).includes(photo.id));
    const q = photo.quality || {};
    const reasons = ((photo.judge && photo.judge.reasons) || []).map((k) => WHY[k] || k).join('・');
    const box = html(`
      <div class="viewer" role="dialog" aria-modal="true">
        <div class="viewer-bar">
          <span>${rec ? `${rec.seq}件目・` : ''}${(photo.index ?? 0) + 1}枚目</span>
          <span class="seg">${kinds.map((k, i) => `<button type="button" data-kind="${k}" class="${i === 0 ? 'on' : ''}">${label[k]}</button>`).join('')}</span>
          <button type="button" class="viewer-close" aria-label="閉じる">閉じる</button>
        </div>
        <div class="viewer-body"><img alt=""></div>
        <p class="viewer-note">字の高さ ${q.lineH != null ? Math.round(q.lineH) : '—'}px・行 ${q.nLines ?? '—'}・ぼけ ${q.blurRel != null ? q.blurRel.toFixed(3) : '—'}・紙の明るさ ${q.paper != null ? Math.round(q.paper) : '—'}${reasons ? `・${esc(reasons)}` : ''}</p>
      </div>`);
    const img = $('img', box);
    const show = async (kind) => {
      const b = await store.getBlob(store.photoKey(photo.id, kind));
      if (b) img.src = objectUrl(b);
      for (const el of box.querySelectorAll('[data-kind]')) el.classList.toggle('on', el.dataset.kind === kind);
    };
    box.addEventListener('click', (ev) => {
      const k = ev.target.closest('[data-kind]');
      if (k) { show(k.dataset.kind); return; }
      if (ev.target.closest('.viewer-close')) box.remove();
    });
    document.body.appendChild(box);
    if (kinds.length) show(kinds[0]);
  }

  /** Mac へ送る。まとめる →（指で押して）共有の画面を開く、の2段階 */
  async function markSent(bundle) { bundle.sentAt = Date.now(); await store.updateBundle(bundle.id, { sentAt: bundle.sentAt }); }

  async function openSend(bundle, failed = false) {
    const box = html(`
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-card">
          <h2>束 ${bundle.no} を Mac へ送る</h2>
          <p class="send-state">写真をまとめています…</p>
          <div class="modal-btns">
            <button type="button" class="btn main" data-send="share" hidden>共有の画面を開く</button>
            <button type="button" class="btn" data-send="save" hidden>ファイルとして保存する</button>
            <button type="button" class="btn plain" data-send="close">閉じる</button>
          </div>
          <p class="sub">送るのは、あなたが選んだ相手だけです。</p>
        </div>
      </div>`);
    document.body.appendChild(box);
    const state = $('.send-state', box);
    let made = null;
    box.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-send]');
      if (!b) return;
      if (b.dataset.send === 'close') { box.remove(); return; }
      if (!made) return;
      try {
        if (b.dataset.send === 'share') {
          const r = await shareFile(made.file, `レシート帳 束${bundle.no}`);
          if (r === 'shared') { await markSent(bundle); state.textContent = '共有の画面で送りました。Mac の「ダウンロード」に届いているか、確かめてください。'; }
        } else {
          downloadFile(made.file);
          await markSent(bundle);
          state.textContent = '保存を始めました。iPhone の「ファイル」アプリの「ダウンロード」を見てください。';
        }
      } catch (e) {
        console.error(e);
        state.textContent = '送れませんでした。「ファイルとして保存する」を試してください。';
        $('[data-send="save"]', box).hidden = false;
      }
    });
    try {
      made = ready ? ready.made : await buildBundleZip(bundle.id, { onProgress: (n, total) => { state.textContent = `写真をまとめています…（${n}/${total}）`; } });
      const shareable = canShareFile(made.file);
      state.textContent = `${failed ? '共有の画面を開けませんでした。もう一度押すか、ファイルとして保存してください。' : ''}まとまりました（${made.photos}枚・${fmtBytes(made.size)}）。${shareable ? '下のボタンを押して、AirDrop で Mac を選んでください。' : 'このブラウザでは、共有の画面が使えません。ファイルとして保存してください。'}`;
      $('[data-send="share"]', box).hidden = !shareable;
      $('[data-send="save"]', box).hidden = false;
    } catch (e) {
      console.error(e);
      state.textContent = 'まとめられませんでした。写真が多すぎるかもしれません。';
    }
  }

  await render();
  return {
    unmount() {
      alive = false;
      unwatch();
      for (const u of urls) URL.revokeObjectURL(u);
      for (const el of document.querySelectorAll('.viewer, .modal')) el.remove();
    },
  };
}
