// 合図の音。袋が決まった瞬間に、画面を見なくても分かるようにする。
//   済みの袋 … ピッ（高い音）／待ち置き … ピポッ（2つ上がる）／目視の袋 … ブブッ（低い音2つ）
//   1枚撮れた（続きがある）… カッ／もう一度 … ポ（低く短い）
// iPhone は、指で画面を押したあとでないと音を出せない。最初のボタンで unlock() を呼ぶ。
// ※ iPhone の消音スイッチが入っていると、鳴らないことがある（実際の iPhone では未確認）。だから、色と文字でも必ず出す。

let ctx = null;
let enabled = true;

export function setSoundEnabled(on) { enabled = !!on; }

/** 指で押したときに呼ぶ（音を出せるようにする） */
export function unlockSound() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!ctx) ctx = new AC();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    // 消音スイッチが入っていても鳴るように頼む（対応している iPhone だけ。だめなら何もしない）
    if (navigator.audioSession) { try { navigator.audioSession.type = 'playback'; } catch (e) { /* 無視 */ } }
  } catch (e) { /* 音が出せなくても、進める */ }
}

// ───────── 声（何月か） ─────────
let speaking = false;
/** 声を出すか。入れるときは、指で押したその場で呼ぶ（iPhone は、押したあとでないと声を出せない） */
export function setSpeakEnabled(on) {
  speaking = !!on;
  try { if (!on && window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { /* 無視 */ }
}
/** 指で押したときに呼ぶ（声を出せるようにする）。音の無い一言を流しておく */
export function unlockSpeech() {
  if (!speaking || !window.speechSynthesis) return;
  try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; window.speechSynthesis.speak(u); } catch (e) { /* 無視 */ }
}
export function speak(text) {
  if (!speaking || !text || !window.speechSynthesis) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ja-JP'; u.rate = 1.15;
    window.speechSynthesis.cancel(); // 前の言葉が残っていたら、新しいほうを言う
    window.speechSynthesis.speak(u);
  } catch (e) { /* 声が出せなくても、文字で出ている */ }
}

function tone(freq, start, dur, { type = 'sine', gain = 0.22 } = {}) {
  const t0 = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

const SOUNDS = {
  done: () => { tone(1320, 0, 0.14); },
  wait: () => { tone(880, 0, 0.1); tone(1175, 0.11, 0.14); },
  manual: () => { tone(196, 0, 0.13, { type: 'square', gain: 0.16 }); tone(196, 0.17, 0.16, { type: 'square', gain: 0.16 }); },
  shot: () => { tone(660, 0, 0.06, { type: 'triangle', gain: 0.18 }); },
  retry: () => { tone(330, 0, 0.09, { type: 'triangle', gain: 0.14 }); },
  ask: () => { tone(523, 0, 0.09); tone(523, 0.13, 0.09); },
};

/** @param {'done'|'wait'|'manual'|'shot'|'retry'|'ask'} name */
export function beep(name) {
  if (!enabled || !ctx || ctx.state !== 'running') return;
  try { (SOUNDS[name] || SOUNDS.shot)(); } catch (e) { /* 無視 */ }
}
