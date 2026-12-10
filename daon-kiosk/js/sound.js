// 키오스크에서 나는 소리: 터치음과 안내 음성(다온이 목소리와 구분되게 브라우저 음성 사용).
let ctx;

export function beep() {
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    const t = ctx.currentTime;
    const osc = ctx.createOscillator(); const vol = ctx.createGain();
    osc.frequency.value = 1400;
    vol.gain.setValueAtTime(0.12, t); vol.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    osc.connect(vol).connect(ctx.destination);
    osc.start(t); osc.stop(t + 0.1);
  } catch { /* 소리를 못 내도 연습은 계속 */ }
}

export function kioskVoice(text) {
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ko-KR'; u.pitch = 1.3;
  const v = speechSynthesis.getVoices().find((x) => x.lang?.startsWith('ko'));
  if (v) u.voice = v;
  speechSynthesis.speak(u);
}
