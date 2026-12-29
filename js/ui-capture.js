// 撮る画面。カメラの映像を見せて、進行の係（receipt/session.js）の言うとおりに撮り、
// 撮ったあとの段取り（flow.js）に渡して、結果を色・文字・音で出す。
// いつ撮るか・どの袋かの決まりは、この画面では決めない（設計メモ 4-7）。ここは、うすい画面。
//
// iPhone で映像を扱う工夫（映像の箱の大きさを自分で決める・つなぎ直すときは <video> を取り替える・
// カメラは止めずに休ませる）は、名刺アプリの ui-capture.js と camera.js から持ってきた。
// 映像の部品（<video>）は、かならず document.createElement で作る（下の makeVideo。画面の HTML の中には書かない）。
//   2026-12-28、版 0.2.0 を実際の iPhone（ホーム画面から）で開いたら、映像がまっ黒で、紙のふちの線だけが出た。
//   iOS 27 の不具合（WebKit の不具合 323213・320979）で、ひな形（<template>）の中で生まれた <video> は、画面に映らない。
// ※ 直した版（0.2.1）が実際の iPhone で映るかは、まだ確かめていない。

import { APP_VERSION } from '../config.js';
import { openCamera, restCamera, cameraSupported } from './camera.js';
import { createGrabber, grayToCanvas, grayToJpeg, canvasToJpeg, edgeLinesCanvas, FRAME_DEFAULTS, jpegMatchesGray } from './frames.js';
import { createProcessor } from './processor.js';
import { createFlow, slimBand } from './flow.js';
import { createSession } from './receipt/session.js';
import { createSweepSession } from './receipt/sweep.js';
import { bandSides, detectBand } from './receipt/band.js';
import { shotRegion } from './receipt/pipeline.js';
import * as store from './store.js';
import { beep, unlockSound, setSoundEnabled, setSpeakEnabled, unlockSpeech, speak } from './feedback.js';
import { watch as watchSend, isSending, removeReceipt } from './outbox.js';
import { openReview } from './ui-review.js';
import { getAddress, hello, createMonthReader, monthWords } from './mac.js';
import { $, html, sleep, toast, ask } from './util.js';

const TICK_MS = 150;      // かざしている間、紙をさがす間隔（進行の係の数字は、この間隔を前提にしている）
const LOOKS_FLUSH = 400;  // かざしている間の記録を、何行たまったら保存するか
const HOVER_AFTER_MS = 1500; // 紙が見えてから、これだけたっても撮れていないときから、かざしている間の小さな写しを残しはじめる（すぐ撮れた回は、残さない）
const HOVER_MS = 700;     // その写しを残す間隔
const HOVER_GONE_MS = 1000; // 紙が、これだけ見えなくなったら、数え直す
const HOVER_MAX = 120;    // 撮る画面を開いている間に、残す枚数（1枚 20〜40KB ほど）。これを超えたら、古いものから消す（新しいものを残す）
const RESULT_MS = 1500;   // 袋の合図を、大きく出しておく長さ
const MONTH_MS = 2600;    // 「12月」を、大きく出しておく長さ
const STRIP_GUTTER = 64;  // 右はしの帯の分（px）。映像と重ならないように、あけておく（css の .cap-strip と合わせる）

const TONE_COLOR = { info: '#3ECFCA', good: '#34D399', warn: '#FBBF24', bad: '#FB923C' }; // info は、白い紙のふちでも見える色
const BAG_VIEW = {
  done: { icon: '✅', label: '済みの袋へ', sound: 'done' },
  wait: { icon: '⏳', label: '待ち置きへ', sound: 'wait' },
  manual: { icon: '🟧', label: '目視の袋へ', sound: 'manual' },
};
const MARK = { ok: '✓', hand: '✋', ng: '✕' };

function cameraErrorText(e) {
  const n = e && e.name;
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'カメラの許可が出ていません。\nもう一度ためして「許可」を押してください。\n出ないときは、iPhone の「設定」→「アプリ」→「Safari」→「カメラ」を「許可」か「確認」にしてください。';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'カメラが見つかりません。';
  if (n === 'NotReadableError' || n === 'AbortError') return 'カメラを使えませんでした。\nほかのアプリがカメラを使っていたら、閉じてから、もう一度ためしてください。';
  return 'カメラを開けませんでした。もう一度ためしてください。';
}

/**
 * @param {HTMLElement} root
 * @param {{ onDone: (bundle: object|null) => void }} opts 束を終えたとき（bundle は、終えた束。1件も無ければ null）
 * @returns {Promise<{ unmount: () => void }>}
 */
export async function mountCapture(root, { onDone }) {
  const settings = await store.getSettings();
  setSoundEnabled(settings.sound);
  setSpeakEnabled(settings.speak);
  const mac = await getAddress(); // つないだ Mac（無ければ null。そのときは、どこにも送らない）
  let bundle = await store.findOpenBundle();
  const reused = !!bundle;
  if (!bundle) bundle = await store.createBundle({ appVersion: APP_VERSION, userAgent: navigator.userAgent });
  const recovered = await store.recoverOrphans(bundle.id);
  const before = await store.listReceipts(bundle.id);
  // 前に「撮りはじめる」を押しただけで、1件も撮らなかった束を使うときは、始まりの時刻をいまに直す
  if (reused && !before.length) bundle = (await store.updateBundle(bundle.id, { startedAt: Date.now(), appVersion: APP_VERSION, userAgent: navigator.userAgent })) || bundle;
  const counts = store.countBags(before);
  let review = null; // 撮れた写真を見る画面（開いている間だけ）
  const taken = []; // この画面で撮り終わった件（新しいものが後ろ。「直前を消す」で使う）
  const firstSeq = before.reduce((m, r) => Math.max(m, r.seq || 0), 0) + 1;

  root.innerHTML = '';
  const wrap = html(`
    <section class="cap">
      <header class="cap-top">
        <div class="cap-bundle">束 <b>${bundle.no}</b></div>
        <div class="cap-bags" aria-label="袋ごとの件数">
          <span class="bag done">済 <b data-bag="done">0</b></span>
          <span class="bag wait">待ち <b data-bag="wait">0</b></span>
          <span class="bag manual">目視 <b data-bag="manual">0</b></span>
        </div>
        ${mac ? '<button type="button" class="cap-voice" aria-label="声で読み上げる"></button>' : ''}
        <button type="button" class="cap-finish">終わる</button>
      </header>
      <div class="cap-view" data-tone="info">
        <canvas class="cap-overlay"></canvas>
        <div class="cap-prev" hidden><span class="cap-prev-label"></span></div>
        <button type="button" class="cap-last" data-act="review" hidden aria-label="直前に撮った写真を見る・消す"><span>直前</span><i></i><span>見る</span></button>
        <div class="cap-strip" data-act="review" role="button" hidden aria-label="撮れた分を見る・消す">
          <span class="cap-strip-end" data-end="top">上</span>
          <div class="cap-strip-body"></div>
          <span class="cap-strip-end" data-end="bottom">下</span>
          <span class="cap-strip-see">見る</span>
        </div>
        <div class="cap-flash"></div>
        <div class="cap-result" hidden><span class="cap-result-icon"></span><b class="cap-result-month" hidden></b><span class="cap-result-text"></span></div>
        <div class="cap-msg" hidden><p></p><button type="button" class="btn main cap-retry">もう一度ためす</button></div>
        <div class="cap-ver"></div>
        <div class="cap-mac" hidden></div>
        <div class="cap-diag"></div>
      </div>
      <div class="cap-guide-row">
        <div class="cap-guide" data-tone="info" role="status" aria-live="polite"><span class="cap-guide-text">カメラを準備しています…</span></div>
      </div>
      <div class="cap-ask" hidden>
        <button type="button" class="btn main" data-act="joined" hidden>つながっている</button>
        <button type="button" class="btn main" data-act="ok" hidden>読めるので済みにする</button>
      </div>
      <footer class="cap-bottom">
        <div class="cap-side">
          <button type="button" class="btn small" data-act="redo" disabled>やり直す</button>
          <button type="button" class="btn small" data-act="manual">目視にする</button>
        </div>
        <button type="button" class="cap-shutter" data-act="shutter" aria-label="シャッター"><span></span></button>
        <div class="cap-side">
          <button type="button" class="btn small tall" data-act="end" disabled>このレシートは<br>終わり</button>
        </div>
      </footer>
    </section>`);
  wrap.classList.toggle('diag', !!settings.diag);
  root.appendChild(wrap);
  document.documentElement.classList.add('cap-dark');

  const view = $('.cap-view', wrap);
  const overlay = $('.cap-overlay', wrap);
  const guide = $('.cap-guide', wrap);
  const guideRow = $('.cap-guide-row', wrap);
  const guideText = $('.cap-guide-text', wrap);
  const msg = $('.cap-msg', wrap);
  const verBox = $('.cap-ver', wrap);
  const diagBox = $('.cap-diag', wrap);
  const flash = $('.cap-flash', wrap);
  const resultBox = $('.cap-result', wrap);
  const prevBox = $('.cap-prev', wrap);
  const stripBox = $('.cap-strip', wrap);
  const stripBody = $('.cap-strip-body', wrap);
  const askRow = $('.cap-ask', wrap);
  const btn = (act) => $(`[data-act="${act}"]`, wrap);
  /**
   * 映像の部品（<video>）を作る。かならず、この画面の document.createElement で作る。
   * util.js の html() は、ひな形（<template>）で部品を作る。ひな形の中で生まれた <video> を画面に入れると、
   * iOS 27 では、カメラの映像がまっ黒のまま映らない（板に写した絵は動くので、紙のふちの線だけが出る）。
   */
  function makeVideo() {
    const v = document.createElement('video');
    v.className = 'cap-video';
    for (const name of ['playsinline', 'muted', 'autoplay']) v.setAttribute(name, '');
    v.playsInline = true; v.muted = true; v.autoplay = true;
    return v;
  }
  let video = makeVideo();
  view.insertBefore(video, overlay); // 線を描く板の下に置く

  const abort = new AbortController();
  let alive = true;
  let stream = null, videoUsed = false, startSeq = 0;
  let busy = false;       // 撮っている・保存している・たずねている間（その間、次のコマは撮らない）
  let loopOn = false;
  let lastSmall = null;
  let suggest = new Set(); // 進行の係がすすめた手のボタン
  let curShots = [];       // いまの件（途中）の、見本の絵
  let lastT = null;        // いちばん新しく撮った1コマの、時間の内わけ（左上の字に出す）
  let tickAvg = null;      // かざしている間の1回（小さな写し＋紙さがし）にかかる時間の、ならした値（ms）
  let warmed = false;      // 処理の係の準備運動を、もう頼んだ
  let resultTimer = null;
  let wake = null;

  const sweep = settings.sweep !== false; // なぞり撮り（設計メモ 4-17）
  const session = sweep ? createSweepSession() : createSession();
  // 保存する紙の絵（補正前・補正後）の JPEG は、処理の係（Worker）に作らせる。作れない端末では、画面の側で作る
  const processor = createProcessor({ jpegQuality: FRAME_DEFAULTS.JPEG_PAPER, verifyJpeg: jpegMatchesGray });
  const grab = createGrabber(() => video);
  const ms = (from) => Math.round(performance.now() - from);

  // ───────── 保存（段取りの係に渡す、保存の係） ─────────
  /** 保存する絵がそろうのを待つ。待った時間と、保存にかかった時間を、その1コマの内わけ（cand.t）に書く */
  async function saveWith(cand, write) {
    const t = cand.t || {};
    const ta = performance.now();
    const files = await cand.files();
    t.files = ms(ta);
    const tb = performance.now();
    const out = await write(files);
    t.save = ms(tb);
    return out;
  }
  /** 写真の記録に足すもの。made は、紙の絵（JPEG）を作った所（'worker'＝処理の係／'main'＝画面の側） */
  const photoInfo = (meta, cand) => ({ ...meta, video: cand.video, made: (cand.t && cand.t.jpeg) || null });
  const flowStore = {
    addPhoto: (meta, cand) => saveWith(cand, (files) => store.addPhoto(photoInfo(meta, cand), files)),
    // 1件の最後の1枚。写真と件を、ひとまとまりで書く（端末への書き込みを待つのが、1回で済む）
    addPhotoAndClose: (meta, cand, rec) => saveWith(cand, (files) => store.addPhotoAndClose(photoInfo(meta, cand), files, rec)),
    closeReceipt: (rec) => store.closeReceipt(rec),
    deletePhotos: (ids) => store.deletePhotos(ids),
    async addTrace(entry, cand) {
      const ta = performance.now();
      const small = cand && settings.keepRejected && !(sweep && entry.data && entry.data.outcome === 'retry') ? await cand.smallJpeg() : null;
      await store.addTrace(entry, small);
      if (cand && cand.t) cand.t.trace = ms(ta);
    },
  };
  const flow = createFlow({ session, store: flowStore, bundleId: bundle.id, firstSeq, clock: () => Date.now() });

  /** 小さな写し（RGBA）を JPEG にする。かざしている間の Canvas は書きかわるので、覚えておいた中身から作る */
  async function smallToJpeg(small) {
    const c = document.createElement('canvas');
    c.width = small.w; c.height = small.h;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(small.rgba), small.w, small.h), 0, 0);
    try { return await canvasToJpeg(c, FRAME_DEFAULTS.JPEG_SMALL); } finally { c.width = 1; c.height = 1; }
  }

  /**
   * 撮った1コマを、段取りの係に渡す形にする。
   * 見本の絵（thumb・head・tail）は、初めて使うときに作る（1枚で終わるレシートでは使わないので、作らない）。
   * @param {object} t 時間の内わけ（書き足していく）
   * @param {{ full: Promise<Uint8Array|null>|null, small: Promise<Uint8Array|null> }} extras 撮ったその場で作りはじめた、試し撮りの記録の JPEG
   * @param {Promise<{rect:ArrayBuffer,clean:ArrayBuffer|null,ms:number}|null>} paperJpegs 処理の係が作る、紙の絵の JPEG（作れなければ null）
   */
  function makeCand(shot, small, videoSize, t, extras, paperJpegs) {
    const paper = shot.clean || shot.rect;
    const lines = shot.quality ? shot.quality.lines : null;
    let filesOnce = null;
    async function buildFiles() {
      const pre = await paperJpegs.catch(() => null);
      let rect, clean;
      if (pre && pre.rect) {
        rect = new Uint8Array(pre.rect);
        clean = pre.clean ? new Uint8Array(pre.clean) : null;
        t.jpeg = 'worker'; t.jpegMs = pre.ms;
      } else {
        // 処理の係では作れなかった（古い端末・「もう一度」のコマを手で残すとき など）。ここで作る
        const tj = performance.now();
        [rect, clean] = await Promise.all([grayToJpeg(shot.rect), shot.clean ? grayToJpeg(shot.clean) : null]);
        t.jpeg = 'main'; t.jpegMs = ms(tj);
      }
      const [full, sm] = await Promise.all([extras.full && extras.full(), extras.small]);
      // なぞり撮りの写真は、切り出した絵が紙の一部だけのことがある。元のコマが無いまま「撮れました」と言わない
      if (sweep && !full) throw new Error('元のコマの絵を作れませんでした');
      const out = { rect };
      if (clean) out.clean = clean;
      if (full) out.full = full;
      if (sm) out.small = sm;
      return out;
    }
    let views = null;
    return {
      shot, small, video: videoSize, t,
      /** 見本の絵（右はしの帯に出す小さな絵・紙の頭の数行・おしりの数行） */
      get views() {
        if (!views) views = { thumb: grayToCanvas(paper, 40), head: edgeLinesCanvas(paper, lines, 'head'), tail: edgeLinesCanvas(paper, lines, 'tail') };
        return views;
      },
      smallJpeg: () => extras.small,
      /** 保存する絵（JPEG）。何回呼んでも、作るのは1回 */
      files() { if (!filesOnce) filesOnce = buildFiles(); return filesOnce; },
    };
  }

  // ───────── 表示 ─────────
  function showBags() {
    for (const k of ['done', 'wait', 'manual']) $(`[data-bag="${k}"]`, wrap).textContent = String(counts[k]);
  }
  /**
   * 左上の小さな字。版・映像の大きさ・いちばん新しく撮った1コマにかかった時間（ms）。
   *   計 … シャッターから合図まで ／ 撮 … コマの取り出し ／ 処 … 紙の処理 ／ 判 … 袋を決める ／ 絵 … 保存する絵を待つ ／ 保 … 保存
   *   見 … かざしている間の1回（紙さがし）
   * 「直」は、処理を別の所（Worker）で動かせなかった印。「絵」のあとの「*」は、紙の絵を画面の側で作った印。
   */
  function showVer() {
    const v = String(APP_VERSION).split('（')[0];
    const parts = [`版 ${v}`];
    if (video.videoWidth) parts.push(`${video.videoWidth}×${video.videoHeight}`);
    if (processor.mode !== 'worker') parts.push('直');
    const t = lastT;
    if (t && t.total != null) {
      const cut = [`撮${t.grab}`, `処${t.proc}`];
      if (t.take != null) cut.push(`判${t.take}`);
      if (t.files != null) cut.push(`絵${t.files}${t.jpeg === 'main' ? '*' : ''}`);
      if (t.save != null) cut.push(`保${t.save}`);
      parts.push(`計${t.total}（${cut.join(' ')}）`);
    }
    if (tickAvg != null) parts.push(`見${Math.round(tickAvg)}`);
    // 版だけは、いつも出す。残りは、設定で「調べるための字」を出したときだけ見える（css の .cap.diag）
    verBox.textContent = parts[0];
    if (parts.length > 1) { const more = document.createElement('span'); more.textContent = `・${parts.slice(1).join('・')}`; verBox.appendChild(more); }
  }
  /**
   * 左上の字の下に出す、調べるための字（試し撮り版のあいだ）。うまく撮れないときに、画面の写し1枚で、理由が分かるようにする。
   *   見 … かざしている間のいま（案内の種類・止まったか・紙の数字）
   *   撮 … いちばん新しく撮った1コマ（どうなったか・理由・紙の数字・字の高さ・字の黒さ・薄い所・ぼけ）
   * 紙の数字：はし（上・下。○＝見えた／外＝画面の外へ続く／×＝隠れている）・隠＝とぎれた行・へこ＝へこんだ・出っぱった行／紙の行の数（％）・傾き（度）
   * 出すだけで、判定には使わない。出せなくても、撮るほうは止めない。
   */
  const END_MARK = { seen: '○', out: '外', covered: '×' };
  let diagLook = '', diagShot = '';
  function bandWords(b) {
    if (!b || !b.found) return `紙なし${b && b.why ? `(${b.why})` : ''}`;
    const rows = Math.max(1, b.yBottom - b.yTop + 1);
    const hid = b.hiddenRows || 0, dent = b.dentRows || 0;
    return `はし${END_MARK[b.topKind] || '?'}${END_MARK[b.bottomKind] || '?'} 隠${hid}+へこ${dent}/${rows}行(${((hid + dent) / rows * 100).toFixed(1)}%) 傾${Number(b.tiltDeg).toFixed(1)}${b.sideClipped ? ' はみ出し' : ''}`;
  }
  function showDiag() {
    const text = [diagLook, diagShot].filter(Boolean).join('\n');
    if (diagBox.textContent !== text) diagBox.textContent = text;
  }
  function noteDiagLook(r) {
    try { diagLook = `見 ${r.guide.code}${r.still ? ' 止' : ''}・${bandWords(r.band)}`; showDiag(); } catch (e) { /* 出せなくてもよい */ }
  }
  function noteDiagShot(cand, res) {
    try {
      const s = cand.shot, q = s.quality, j = s.judge, out = res && res.out;
      const how = `${out ? out.outcome : '?'}${res && res.receipt ? `→${res.receipt.bag}` : ''}${j && j.reasons && j.reasons.length ? `:${j.reasons.join(',')}` : ''}`;
      const qs = q && q.nLines ? ` 字${Math.round(q.lineH)} 黒${Math.round(q.inkDark)} 薄${Number(q.faintFrac).toFixed(2)} ぼけ${Number(q.blurRel).toFixed(2)}` : '';
      diagShot = `撮 ${how}・${bandWords(s.band)}${qs}`;
      showDiag();
    } catch (e) { /* 出せなくてもよい */ }
  }
  function showGuide(g) {
    if (guideText.textContent !== g.text) {
      guideText.textContent = g.text;
      // 3行になる長い文は、字を少し小さくして、段の中に収める（映像に重ねない）
      guide.classList.remove('long');
      if (guide.offsetHeight > guideRow.clientHeight + 2) guide.classList.add('long');
    }
    guide.dataset.tone = g.tone || 'info';
    view.dataset.tone = g.tone || 'info';
  }
  function showMsg(text) {
    $('p', msg).textContent = text;
    msg.hidden = false;
    guide.hidden = true;
  }
  function flashNow() {
    flash.classList.remove('on');
    void flash.offsetWidth; // アニメーションをやり直す
    flash.classList.add('on');
  }
  function showResult(bag, text) {
    const v = BAG_VIEW[bag];
    if (!v) return;
    $('.cap-result-icon', resultBox).textContent = v.icon;
    $('.cap-result-text', resultBox).textContent = text || v.label;
    resultBox.dataset.bag = bag;
    delete resultBox.dataset.month;
    $('.cap-result-icon', resultBox).hidden = false;
    $('.cap-result-month', resultBox).hidden = true;
    resultBox.hidden = false;
    clearTimeout(resultTimer);
    resultTimer = setTimeout(() => { resultBox.hidden = true; }, RESULT_MS);
    beep(v.sound);
  }

  // ───────── 何月か（つないだ Mac に読んでもらう） ─────────
  let monthReader = null; // いまの件の分
  let monthSeq = 0;       // 終わった件の数え番号（古い件の答えが遅れて来ても、新しい件の上に出さない）
  /** 残すと決めた写真を、すぐ Mac に読ませはじめる。撮っている間に読み終わる */
  function readMonth(cand) {
    if (!mac) return;
    if (!monthReader) monthReader = createMonthReader(mac);
    monthReader.add(cand.files().then((f) => f.full || f.rect));
  }
  /** 件が終わった。答えが来たら、大きく出す */
  function tellMonth(receipt, bagText) {
    const reader = monthReader;
    monthReader = null;
    if (!reader) return;
    const mine = ++monthSeq;
    reader.result().then((m) => {
      if (m.month) store.updateReceipt(receipt.id, { month: m.month, monthYear: m.year, monthEntity: m.entity || null }).catch(() => {});
      if (!alive) return;
      showMac(!m.offline);
      if (mine !== monthSeq) return;
      const w = monthWords(m);
      if (m.offline) return; // つながらないときは、これまでどおり、袋の合図だけ
      $('.cap-result-icon', resultBox).hidden = true;
      const big = $('.cap-result-month', resultBox);
      big.textContent = w.big; big.hidden = false;
      $('.cap-result-text', resultBox).textContent = [w.small, bagText].filter(Boolean).join('\n');
      resultBox.dataset.month = m.month ? 'yes' : 'no';
      resultBox.hidden = false;
      clearTimeout(resultTimer);
      resultTimer = setTimeout(() => { resultBox.hidden = true; }, MONTH_MS);
      speak(w.say);
    });
  }
  let sendText = ''; // 前の束を送っている間は、進みぐあいも出す
  function showMac(on) {
    const el = $('.cap-mac', wrap);
    el.textContent = on ? `Mac ✓${sendText}` : 'Mac につながっていません（月は出ません）';
    el.dataset.on = on ? 'yes' : 'no';
    el.hidden = false;
  }
  if (mac) hello(mac).then((on) => { if (alive) showMac(on); });
  if (mac) abort.signal.addEventListener('abort', watchSend((job) => {
    const next = job.state === 'send' ? ` 送信 ${Math.floor(job.share * 100)}%` : job.state === 'ok' ? ' 届いた' : '';
    if (next === sendText) return;
    sendText = next;
    if (alive && (isSending(job) ? next : true) && job.state !== 'ng') showMac(true);
  }));
  const voice = $('.cap-voice', wrap);
  function showVoice() { voice.textContent = settings.speak ? '🔊 声' : '🔇 声'; voice.setAttribute('aria-pressed', String(!!settings.speak)); }
  if (voice) {
    showVoice();
    voice.addEventListener('click', () => {
      settings.speak = !settings.speak;
      setSpeakEnabled(settings.speak);
      showVoice();
      if (settings.speak) speak('声を出します'); // 押したその場で出す（iPhone は、これで次からも声を出せる）
      store.saveSettings({ speak: settings.speak }).catch(() => {});
    }, { signal: abort.signal });
  }

  /** 右はしの帯（撮れた分を小さくつないだ絵）と、「この行から続きを」 */
  function showProgress() {
    const n = curShots.length;
    stripBox.hidden = n === 0;
    $('.cap-last', wrap).hidden = n > 0 || !taken.length;
    prevBox.hidden = true;
    stripBody.innerHTML = '';
    if (!n) return;
    if (sweep) {
      // なぞり撮り: 何枚撮れたかと、新しい数枚だけを出す（つなぎ目・紙のはしは、ここでは言わない）
      $('[data-end="top"]', stripBox).textContent = `${n}枚`;
      $('[data-end="bottom"]', stripBox).textContent = '';
      for (const s of curShots.slice(-3)) if (s.thumb) stripBody.appendChild(s.thumb);
      return;
    }
    const cover = session.cover;
    const up = cover.order === 'up';
    // 帯は、いつも紙の上を上にして並べる（下から上へ撮ったときは、逆に並べる）
    const order = curShots.map((s, i) => i);
    if (up) order.reverse();
    const firstOk = cover.first === 'seen';
    const lastMark = cover.last === 'seen' ? '✓' : cover.last === 'forced' ? '✋' : '…';
    $('[data-end="top"]', stripBox).textContent = `上 ${up ? lastMark : firstOk ? '✓' : '…'}`;
    $('[data-end="bottom"]', stripBox).textContent = `下 ${up ? (firstOk ? '✓' : '…') : lastMark}`;
    order.forEach((i, pos) => {
      if (pos > 0) {
        const j = up ? cover.joints[i] : cover.joints[i - 1];
        const m = document.createElement('span');
        m.className = `cap-strip-joint ${j || 'ng'}`;
        m.textContent = MARK[j] || '?';
        stripBody.appendChild(m);
      }
      const t = curShots[i].thumb;
      if (t) stripBody.appendChild(t);
    });
    // 前の写真の、つなぐ側の数行
    const last = curShots[n - 1];
    const piece = up ? last.head : last.tail;
    if (piece && session.shotsInProgress > 0) {
      prevBox.innerHTML = '';
      const label = document.createElement('span');
      label.className = 'cap-prev-label';
      label.textContent = up ? 'この行まで、上へ ↑' : 'この行から続きを ↓';
      prevBox.append(label, piece);
      prevBox.dataset.side = up ? 'bottom' : 'top';
      prevBox.hidden = false;
    }
  }

  function refreshButtons() {
    const p = session.pending;
    const held = !!flow.held;
    const inProgress = session.shotsInProgress > 0;
    // 保留が無くなったら、保留の答えのボタン（つながっている・終わり・読める）のすすめは消す。
    // 「目視にする」「シャッター」のすすめは、次に撮るまで残す
    if (!p) suggest = new Set([...suggest].filter((s) => s === 'shoot' || s === 'manual'));
    // 撮っている途中は「やり直す」、撮り終わっていれば「直前を消す」
    btn('redo').disabled = !(inProgress || held || taken.length);
    btn('redo').textContent = inProgress || held || !taken.length ? 'やり直す' : '直前を消す';
    btn('end').disabled = !(inProgress || (p && p.kind === 'end'));
    btn('end').classList.toggle('hot', !!p && suggest.has('end'));
    btn('manual').classList.toggle('hot', suggest.has('manual'));
    btn('shutter').classList.toggle('hot', suggest.has('shoot'));
    const showJoined = !!p && p.kind === 'joint' && !p.other && suggest.has('joined');
    const showOk = !!p && (p.kind === 'faint' || p.kind === 'covered');
    btn('joined').hidden = !showJoined;
    btn('ok').hidden = !showOk;
    askRow.hidden = !(showJoined || showOk);
  }

  // ───────── 映像の箱（名刺アプリと同じ工夫） ─────────
  function fitVideo() {
    const vw = video.videoWidth, vh = video.videoHeight;
    const cw = view.clientWidth - STRIP_GUTTER, ch = view.clientHeight;
    if (!vw || !vh || cw <= 0 || !ch) { video.style.cssText = ''; return false; }
    const k = Math.min(cw / vw, ch / vh);
    const w = vw * k, h = vh * k;
    const left = (cw - w) / 2, top = (ch - h) / 2;
    for (const el of [video, overlay]) {
      el.style.position = 'absolute';
      el.style.left = `${left.toFixed(2)}px`;
      el.style.top = `${top.toFixed(2)}px`;
      el.style.width = `${w.toFixed(2)}px`;
      el.style.height = `${h.toFixed(2)}px`;
    }
    video.style.objectFit = 'contain';
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const ow = Math.round(w * dpr), oh = Math.round(h * dpr);
    if (overlay.width !== ow || overlay.height !== oh) { overlay.width = ow; overlay.height = oh; }
    return true;
  }
  function nudgeVideo() {
    if (!alive || !fitVideo()) return;
    video.style.height = `${(parseFloat(video.style.height) - 1).toFixed(2)}px`;
    requestAnimationFrame(() => { if (alive) fitVideo(); });
  }
  const onVideoEvent = () => { showVer(); nudgeVideo(); };
  function bindVideo() {
    for (const type of ['loadedmetadata', 'loadeddata', 'resize', 'playing']) video.addEventListener(type, onVideoEvent, { signal: abort.signal });
  }
  bindVideo();
  /** <video> を、まだ映像をつないだことのない新しいものに取り替える（iPhone で映像が小さく映る不具合を避ける） */
  function freshVideo() {
    const next = makeVideo();
    try { video.pause(); } catch (e) { /* 無視 */ }
    video.srcObject = null;
    video.replaceWith(next);
    video = next;
    videoUsed = false;
    bindVideo();
  }
  window.addEventListener('resize', nudgeVideo, { signal: abort.signal });
  window.addEventListener('orientationchange', nudgeVideo, { signal: abort.signal });
  const nudgeTimer = setInterval(() => { if (stream && !document.hidden) nudgeVideo(); }, 2500);

  /** 見つけた帯を、映像の上に線で描く */
  function drawOverlay(band, small, tone) {
    const ctx = overlay.getContext('2d');
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (!band || !band.found || !small) return;
    const sides = bandSides(band); // 左右のふち（折れ・反りで曲がった紙は、曲線に沿った点の並び）
    if (!sides) return;
    const k = overlay.width / small.w; // 映像の箱と小さな写しは、縦横の比が同じ
    const sc = (pts) => pts.map(([x, y]) => [x * k, y * k]);
    const sl = sc(sides.left), sr = sc(sides.right);
    const P = [sl[0], sr[0], sr[sr.length - 1], sl[sl.length - 1]]; // 左上・右上・右下・左下
    const lw = Math.max(3, overlay.width / 120);
    const line = (a, b, color, width, dash = null) => {
      ctx.beginPath();
      ctx.setLineDash(dash || []);
      ctx.lineWidth = width; ctx.strokeStyle = color; ctx.lineCap = 'round';
      ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    };
    const side = TONE_COLOR[tone] || TONE_COLOR.info;
    const poly = (pts) => {
      ctx.beginPath();
      ctx.setLineDash([]);
      ctx.lineWidth = lw; ctx.strokeStyle = side; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    };
    poly(sl);
    poly(sr);
    // 紙のはし。見えた＝緑の線／隠れている＝オレンジの点線／画面の外へ続く＝線なし
    const end = (a, b, kind) => {
      if (kind === 'seen') line(a, b, TONE_COLOR.good, lw * 1.6);
      else if (kind === 'covered') line(a, b, TONE_COLOR.bad, lw * 1.2, [lw * 3, lw * 3]);
    };
    if (sweep) return; // なぞり撮りでは、はしの線を出さない（折り目の影を「はし」と見ることがあり、まぎらわしい）
    end(P[0], P[1], band.topKind);
    end(P[3], P[2], band.bottomKind);
  }

  // ───────── 試し撮りの記録（かざしている間の動き） ─────────
  const LOOK_COLS = ['dt', 'found', 'top', 'bottom', 'width', 'tilt', 'shift', 'resid', 'corners', 'still', 'guide', 'shoot', 'phase'];
  let looks = [], looksT0 = Date.now();
  const r3 = (v) => (v == null ? null : Math.round(v * 1000) / 1000);
  function noteLook(now, r) {
    if (!settings.keepLooks) return;
    if (!looks.length) looksT0 = now;
    const b = r.band, m = r.motion;
    looks.push([now - looksT0, b.found ? 1 : 0, b.found ? b.topKind : (b.why || ''), b.found ? b.bottomKind : '', b.found ? Math.round(b.widthPx) : null, b.found ? r3(b.tiltDeg) : null,
      m && m.known ? Math.round(m.shiftFrac * 10000) / 10000 : null, m && m.known ? r3(m.resid) : null, m ? r3(m.corners) : null, r.still ? 1 : 0, r.guide.code, r.shoot ? 1 : 0, r.phase]);
    if (looks.length >= LOOKS_FLUSH) flushLooks();
  }
  function flushLooks() {
    if (!looks.length) return Promise.resolve();
    const rows = looks;
    looks = [];
    return store.addTrace({ bundleId: bundle.id, at: Date.now(), kind: 'looks', data: { t0: looksT0, tickMs: TICK_MS, small: lastSmall ? [lastSmall.w, lastSmall.h] : null, cols: LOOK_COLS, rows } }).catch(() => {});
  }

  // ───────── 試し撮りの記録（かざしている間の小さな写し） ─────────
  // なかなか撮れないとき、あとで理由を調べられるように、かざしている間の小さな写しを、ときどき残す（試し撮り版のあいだ。設定で止められる）。
  // 1枚も撮れなかった回は、束に絵が無くて、理由を調べられなかった（設計メモ 4-16）。
  // 写しは、このスマホの中に置くだけ（束を「Mac へ送る」で、使う人が自分で出すまで、どこにも出ない）。
  let hoverSince = null, hoverGoneAt = null, hoverLast = 0, hoverBusy = false;
  const hoverIds = []; // 残した記録の番号（古い順）
  function noteHover(now, r) {
    if (!settings.keepHover || !lastSmall || hoverBusy) return;
    // 1件終わって、紙がどくのを待っている間は、残さない（もう撮れている）
    if (r.phase === 'cooldown') { hoverSince = null; return; }
    const b = r.band;
    // 紙らしい物が映っているか（何も無い机・床は、数えない）
    const there = b.found || (!!b.why && !['no_paper', 'low_contrast'].includes(b.why));
    if (!there) {
      if (hoverGoneAt == null) hoverGoneAt = now;
      if (now - hoverGoneAt >= HOVER_GONE_MS) hoverSince = null;
      return;
    }
    hoverGoneAt = null;
    if (hoverSince == null) hoverSince = now;
    if (now - hoverSince < HOVER_AFTER_MS || now - hoverLast < HOVER_MS) return;
    hoverLast = now; hoverBusy = true;
    const data = { dt: now - hoverSince, guide: r.guide.code, phase: r.phase, still: r.still ? 1 : 0, small: [lastSmall.w, lastSmall.h], band: slimBand(b) };
    // 小さな写しは、次のコマで書きかわる。smallToJpeg は、呼んだ時点の中身を写し取ってから、JPEG にする
    smallToJpeg(lastSmall)
      .then((jpeg) => store.addTrace({ bundleId: bundle.id, at: now, kind: 'hover', data }, jpeg))
      .then((id) => {
        hoverIds.push(id);
        if (hoverIds.length > HOVER_MAX) return store.deleteTrace(hoverIds.shift());
        return null;
      })
      .catch(() => {}) // 記録用なので、残せなくても止めない
      .finally(() => { hoverBusy = false; });
  }
  /** 1コマ受け入れたら、数え直す（次の紙・続きは、また HOVER_AFTER_MS たってから） */
  function resetHover() { hoverSince = null; hoverGoneAt = null; }

  // ───────── 撮る ─────────
  /** いまのコマを取って、処理する */
  async function grabAndProcess() {
    if (!stream || !grab.ready()) {
      const e = new Error('カメラの準備ができていません');
      e.code = 'not_ready';
      throw e;
    }
    const t0 = performance.now();
    if (!sweep) flashNow(); // なぞり撮りでは、残すと決めたときに光らせる（ぶれて捨てた1枚で、光らせない）
    // いまのコマを写し取る。同じコマの小さな写しで紙をさがして、紙のまわりだけを読み出す（コマ全体を読むより速い）
    const small = grab.draw();
    const t = { t0, draw: ms(t0) };
    const size = grab.fullSize();
    let band = null, region = null;
    try {
      band = detectBand(small.rgba, small.w, small.h);
      region = shotRegion(band, small.w, size.w, size.h);
    } catch (e) { band = null; region = null; }
    const tr = performance.now();
    const full = grab.readFull(region);
    t.read = ms(tr);
    t.crop = region ? Math.round((region.w * region.h * 100) / (size.w * size.h)) : 100; // 読み出した広さ（コマ全体を100として）
    t.grab = ms(t0);
    // 処理の係（Worker）に、先に渡す。そのあとで、試し撮りの記録の絵（元のコマ・小さな写し）を作りはじめる。
    // 絵を作るのは、係が処理している間に進む（待ち時間を重ねる）
    const tp = performance.now();
    const work = processor.process({ full, small, band, attempt: session.attempt });
    const quiet = (p) => p.catch((e) => { console.error('試し撮りの記録の絵を作れませんでした', e); return null; }); // 記録用なので、作れなくても止めない
    const tx = performance.now();
    const makeFull = () => quiet(grab.fullJpeg().then((b) => { t.fullMs = ms(tx); return b; }));
    const early = !sweep && settings.keepFull ? makeFull() : null;
    const extras = {
      // なぞり撮りでは、残すと決めてから作る（捨てる1枚のために、大きな絵を作らない）。それまで、次のコマは写し取らないので、中身は同じ
      full: sweep ? makeFull : early ? () => early : null,
      small: quiet(smallToJpeg(small)),
    };
    if (!sweep) showGuide({ text: '判定中…', tone: 'info' });
    let shot;
    try {
      shot = await work;
    } finally {
      t.proc = ms(tp);
    }
    t.inside = shot.ms || null;
    t.mode = processor.mode;
    return makeCand(shot, small, { w: size.w, h: size.h }, t, extras, processor.jpegsOf(shot));
  }

  /** 撮った1コマの、時間の内わけを残す（左上の字と、試し撮りの記録）。合図のあとに呼ぶ */
  function noteTiming(cand, res) {
    const t = cand.t;
    // 袋を決めるのにかかった時間（段取りの時間から、絵を待った時間・保存の時間・記録の時間を引いた残り）
    t.take = Math.max(0, t.flow - (t.files || 0) - (t.save || 0) - (t.trace || 0));
    lastT = t;
    showVer();
    const out = res && res.out;
    const { t0, ...rest } = t;
    store.addTrace({
      bundleId: bundle.id, at: Date.now(), kind: 'timing',
      data: {
        ...rest, tick: tickAvg == null ? null : Math.round(tickAvg * 10) / 10,
        outcome: out ? out.outcome : null, keep: !!(out && out.keep), photoId: res ? res.photoId : null, closed: !!(res && res.receipt),
        video: [cand.video.w, cand.video.h], rect: [cand.shot.rect.w, cand.shot.rect.h], jpegMode: processor.jpegMode, jpegWhy: processor.jpegWhy, jpegVerified: processor.jpegVerified,
      },
    }).catch(() => {});
  }

  /** 段取りの係の答えを、画面に出す */
  function apply(res, cand) {
    const out = res && res.out;
    if (!out) return;
    suggest = new Set(out.suggest || []);
    if (out.keep) resetHover();
    if (out.keep && cand && !res.receipt) curShots.push(cand.views);
    if (res.photoId != null && cand) readMonth(cand);
    if (res.receipt) {
      taken.push(res.receipt);
      const lastView = out.keep && cand ? cand.views : curShots.at(-1);
      $('.cap-last i', wrap).replaceChildren(...(lastView && lastView.thumb ? [lastView.thumb] : []));
      counts[res.receipt.bag] += 1;
      counts.total += 1;
      curShots = [];
      showBags();
      const bagText = `${BAG_VIEW[res.receipt.bag].label}${res.receipt.photoIds.length > 1 ? `（${res.receipt.photoIds.length}枚）` : ''}`;
      showResult(res.receipt.bag, bagText);
      tellMonth(res.receipt, bagText);
    } else if (out.keep) { if (sweep) flashNow(); beep('shot'); }
    else if (out.quiet) { /* だまって撮り直す */ }
    else if (out.pending) beep('ask');
    else if (out.outcome !== 'ignored') beep('retry');
    showGuide({ text: out.text, tone: out.tone });
    showProgress();
    if (res.next) apply(res.next, cand);
  }

  async function shoot({ byHand }) {
    const cand = await grabAndProcess();
    const tf = performance.now();
    const res = await flow.shot(cand, { byHand });
    cand.t.flow = ms(tf);
    cand.t.total = ms(cand.t.t0); // シャッターから、合図を出す直前まで
    apply(res, cand);
    noteTiming(cand, res);
    noteDiagShot(cand, res);
  }

  async function onError(e) {
    if (!alive) return; // 画面を離れたあと（処理の係を止めた、など）
    if (e && e.code === 'save_failed') {
      monthReader = null;
      curShots = [];
      showProgress();
      showGuide({ text: '保存できませんでした。もう一度撮ってください', tone: 'warn' });
      console.error('保存できませんでした', e.cause || e);
      const v = await ask({
        title: '保存できませんでした',
        body: 'このレシートは、保存されていません。\nもう一度撮ってください。\n\n続けて出るときは、iPhone の空きが足りないかもしれません。ホームで束を「Mac へ送る」で移してから、古い束を消してください。',
        buttons: [{ label: '撮影を続ける', value: 'go', kind: 'main' }, { label: 'ホームへ戻る', value: 'home' }],
      });
      if (v === 'home') { await leave(false); }
      return;
    }
    if (e && e.code === 'not_ready') { toast('カメラの準備ができていません。少し待ってください'); return; }
    console.error(e);
    toast('うまく処理できませんでした。もう一度どうぞ', 'warn');
  }

  /** ボタン・自動の撮影を、1つずつ順番に行う */
  async function act(fn) {
    if (busy || !alive) return;
    busy = true;
    try { await fn(); } catch (e) { await onError(e); } finally { busy = false; if (alive) refreshButtons(); }
    // 判定中に押されたボタンは、断らずに、終わったらすぐ行う（2026-12-29 の収録で、「いま判定中です」と何度も断っていた）
    if (waiting && alive) { const next = waiting; waiting = null; await act(next); }
  }
  let waiting = null;
  let byButton = false; // いま動いているのが、ボタンの仕事か（二度押しは、覚えない）
  /** ボタンを押したとき。自動の判定中なら、覚えておいて、このあとすぐ行う（覚えるのは、最後に押した1つ） */
  function press(fn) {
    if (byButton) return;
    const job = async () => { byButton = true; try { await fn(); } finally { byButton = false; } };
    if (busy) waiting = job; else act(job);
  }

  async function loop() {
    if (loopOn) return;
    loopOn = true;
    try {
      while (alive && stream && !document.hidden) {
        const t0 = performance.now();
        if (!busy && grab.ready()) {
          let r = null;
          const now = Date.now();
          try {
            lastSmall = grab.small();
            r = session.look(lastSmall, now);
            const dt = performance.now() - t0;
            tickAvg = tickAvg == null ? dt : tickAvg * 0.9 + dt * 0.1;
          } catch (e) { console.error(e); }
          // 最初の1枚が遅くならないように、処理の係に、小さな絵で1回動いてもらう（準備運動）
          if (lastSmall && !warmed) { warmed = true; processor.warm(lastSmall); }
          if (r && !busy) {
            drawOverlay(r.here === false ? null : r.band, lastSmall, r.guide.tone); // レシートと見ていない物には、線を出さない
            showGuide(r.guide);
            noteLook(now, r);
            noteHover(now, r);
            noteDiagLook(r);
            refreshButtons();
            if (r.shoot) await act(() => shoot({ byHand: false }));
            else if (r.finish) await act(async () => apply(await flow.endHere({ auto: true }), null));
          }
        }
        await sleep(Math.max(50, TICK_MS - (performance.now() - t0)));
      }
    } finally {
      loopOn = false;
    }
  }

  // ───────── カメラ ─────────
  async function keepAwake() {
    try { if (navigator.wakeLock && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch (e) { /* 使えなくてもよい */ }
  }
  async function startCamera() {
    if (!alive || stream || document.hidden) return;
    if (!cameraSupported()) {
      showMsg('この開き方では、カメラを映せません。\nhttps:// で始まる住所で開いてください。');
      $('.cap-retry', msg).hidden = true;
      return;
    }
    const mine = ++startSeq;
    const stale = () => mine !== startSeq || !alive || document.hidden || !!stream;
    try {
      const s = await openCamera();
      if (stale()) return;
      if (videoUsed) freshVideo();
      videoUsed = true;
      stream = s;
      video.srcObject = s;
      try { await video.play(); } catch (e) { /* autoplay 属性で始まる */ }
      const track = s.getVideoTracks()[0];
      if (track) {
        track.addEventListener('ended', () => {
          if (stream !== s) return;
          stream = null;
          video.srcObject = null;
          if (alive && !document.hidden) startCamera();
        }, { once: true, signal: abort.signal });
      }
      msg.hidden = true;
      guide.hidden = false;
      keepAwake();
      loop();
      nudgeVideo();
      setTimeout(nudgeVideo, 400);
      setTimeout(nudgeVideo, 1200);
    } catch (e) {
      if (mine !== startSeq || !alive) return;
      showMsg(cameraErrorText(e));
    }
  }
  function stopCamera() {
    startSeq += 1;
    stream = null;
    video.srcObject = null;
    restCamera();
    if (wake) { try { wake.release(); } catch (e) { /* 無視 */ } wake = null; }
  }
  document.addEventListener('visibilitychange', () => {
    if (!alive) return;
    if (document.hidden) { stopCamera(); flushLooks(); } else startCamera();
  }, { signal: abort.signal });
  window.addEventListener('pagehide', () => { flushLooks(); }, { signal: abort.signal });

  // ───────── 終わる ─────────
  /** 撮っている途中の件を、残して閉じる（つなぎ目などが決まらない1コマは、目視の袋へ） */
  async function closeInProgress() {
    for (let i = 0; i < 3 && (session.shotsInProgress > 0 || flow.held); i++) {
      const cand = flow.held;
      let res = await flow.endHere();
      if (!res.out) {
        res = await flow.manual();
        if (res.needShot) { await flow.discard(); break; }
      }
      apply(res, cand);
    }
  }
  async function leave(ended) {
    await flushLooks();
    let doneBundle = null;
    if (ended && counts.total > 0) doneBundle = await store.updateBundle(bundle.id, { endedAt: Date.now(), sentAt: null });
    unmount();
    onDone(doneBundle);
  }
  async function finish() {
    // なぞり撮り: 紙をどけてから「終わる」を押したら、撮り終わっている。聞かずに残す（2026-12-29 の収録で、どけて 0.9秒で押して、聞かれていた）
    if (session.paperGone && !flow.held) apply(await flow.endHere({ auto: true }), null);
    if (session.shotsInProgress > 0 || flow.held) {
      const v = await ask({
        title: '撮っている途中のレシートがあります',
        body: 'ここまで撮った分を、残しますか？',
        buttons: [{ label: '残して終わる', value: 'keep', kind: 'main' }, { label: '捨てて終わる', value: 'drop', kind: 'danger' }, { label: '撮影に戻る', value: 'back' }],
      });
      if (v === 'back') return;
      if (v === 'keep') await closeInProgress(); else await flow.discard();
    }
    await leave(true);
  }

  // ───────── ボタン ─────────
  const handlers = {
    shutter: () => shoot({ byHand: true }),
    async joined() { const cand = flow.held; apply(await flow.confirm(), cand); },
    async ok() { const cand = flow.held; apply(await flow.confirm(), cand); },
    async end() {
      const cand = flow.held;
      const res = await flow.endHere();
      if (!res.out && counts.total > 0) return; // 押したのと同時に、自動で1件おわっていた
      if (!res.out) { toast('まだ1枚も撮れていません'); return; }
      apply(res, cand);
    },
    async manual() {
      let cand = flow.held;
      let res = await flow.manual();
      if (res.needShot) { cand = await grabAndProcess(); res = await flow.manual(cand); }
      if (!res.out) { toast('目視にできる写真がありません。紙を映してから押してください'); return; }
      apply(res, cand);
    },
    /** 右の小さな絵をタップ: カメラを止めて、撮れた写真を見る・消す（ボタンの仕事中は、かざしている間の見張りも止まる） */
    async review() {
      video.pause();
      const before = flow.draftIds;
      review = openReview({
        bundleId: bundle.id, draftIds: () => flow.draftIds, dropDraft: sweep ? (id) => flow.dropPhoto(id) : null,
        onReceiptGone(id) { const i = taken.findIndex((r) => r.id === id); if (i >= 0) { if (i === taken.length - 1) $('.cap-last i', wrap).replaceChildren(); taken.splice(i, 1); } },
      });
      await review.done;
      review = null;
      if (!alive) return;
      if (stream) video.play().catch(() => {});
      const left = flow.draftIds;
      if (left.length < before.length) {
        curShots = curShots.filter((_, i) => left.includes(before[i]));
        // 何月かは、残した写真だけで読み直す
        monthReader = null;
        if (mac && left.length) { monthReader = createMonthReader(mac); for (const id of left) monthReader.add(store.getBlob(store.photoKey(id, 'full')).then((b) => b.bytes)); }
        showGuide({ text: left.length ? `${left.length}枚になりました。続きを撮れます` : 'レシートをかざしてください', tone: 'info' });
      }
      Object.assign(counts, store.countBags(await store.listReceipts(bundle.id)));
      resultBox.hidden = true;
      showBags(); showProgress();
    },
    async redo() {
      if (!(session.shotsInProgress > 0 || flow.held)) {
        const last = taken.at(-1);
        if (!last) return;
        const a = await ask({ title: 'いま撮ったレシートを消しますか？', body: `${last.seq}件目（写真 ${last.photoIds.length}枚）を消します。元に戻せません。`, buttons: [{ label: '消す', value: 'yes', kind: 'danger' }, { label: 'やめる', value: 'no' }] });
        if (a !== 'yes') return;
        await removeReceipt(last);
        taken.pop();
        session.undoLast(); // すぐに同じレシートを撮り直せるように
        monthReader = null; monthSeq += 1; resultBox.hidden = true;
        counts[last.bag] -= 1; counts.total -= 1;
        curShots = [];
        showBags(); showProgress();
        showGuide({ text: `${last.seq}件目を消しました`, tone: 'info' });
        return;
      }
      const v = await ask({ title: 'このレシートをやり直しますか？', body: 'このレシートで撮った写真を消して、1枚目から撮り直します。', buttons: [{ label: 'やり直す', value: 'yes', kind: 'danger' }, { label: 'やめる', value: 'no' }] });
      if (v !== 'yes') return;
      await flow.discard();
      monthReader = null;
      curShots = [];
      suggest = new Set();
      showProgress();
      showGuide({ text: '1枚目から撮り直してください', tone: 'info' });
    },
  };
  wrap.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-act]');
    if (!b || b.disabled) return;
    unlockSound(); unlockSpeech();
    const h = handlers[b.dataset.act];
    if (!h) return;
    press(h);
  }, { signal: abort.signal });
  $('.cap-finish', wrap).addEventListener('click', () => {
    unlockSound();
    press(finish);
  }, { signal: abort.signal });
  $('.cap-retry', msg).addEventListener('click', () => { unlockSound(); msg.hidden = true; guide.hidden = false; startCamera(); }, { signal: abort.signal });

  function unmount() {
    if (!alive) return;
    alive = false;
    flushLooks(); // 戻るボタンで離れたときも、かざしている間の記録を残す
    abort.abort();
    if (review) review.close();
    clearInterval(nudgeTimer);
    clearTimeout(resultTimer);
    stopCamera();
    processor.close();
    grab.release();
    document.documentElement.classList.remove('cap-dark');
  }

  showBags();
  showVer();
  refreshButtons();
  processor.ready.then(() => { if (alive) showVer(); });
  if (recovered) toast(`前回、途中で閉じた写真（${recovered}枚）を、目視の袋に入れました`, 'info', 4000);
  startCamera();

  return { unmount, bundle };
}
