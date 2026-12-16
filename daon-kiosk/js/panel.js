// 오른쪽 패널: 큰 글자 + 음성 동시 출력, 마이크 버튼, 다시 듣기, 글로 쓰기.

import { CONFIG } from './config.js';

const STATUS = {
  idle: ['🎤', '말하기'],
  listening: ['👂', '듣고 있어요'],
  thinking: ['💭', '생각하고 있어요'],
  speaking: ['🔊', '말하고 있어요'],
  off: ['🤫', '지금은 혼자 해 보세요'],
};

export class Panel {
  constructor({ onSpeech, onText, showEnglish }) {
    this.$ = (id) => document.getElementById(id);
    this.onSpeech = onSpeech; this.onText = onText; this.showEnglish = showEnglish;
    this.state = 'idle'; this.enabled = true; this.last = null; this.audio = null; this.rec = null;
    this.$('mic').addEventListener('click', () => this.toggleMic());
    this.$('replay').addEventListener('click', () => this.last && this.play(this.last));
    this.$('text-toggle').addEventListener('click', () => { const f = this.$('text-form'); f.hidden = !f.hidden; if (!f.hidden) f.querySelector('input').focus(); });
    this.$('text-form').addEventListener('submit', (e) => {
      e.preventDefault(); const i = this.$('text-form').querySelector('input');
      const t = i.value.trim(); if (!t) return; i.value = ''; this.setUser(t); this.onText(t);
    });
  }

  setStatus(s) {
    this.state = s;
    const b = this.$('mic');
    const [icon, label] = this.enabled ? STATUS[s] : STATUS.off;
    b.innerHTML = `<span class="mic-icon">${icon}</span><span>${label}</span>`;
    document.querySelector('.right').dataset.state = this.enabled ? s : 'off';
    b.dataset.state = this.enabled ? s : 'off';
    b.disabled = !this.enabled || s === 'thinking';
  }
  setEnabled(on) { if (!on) this.cancelListening(); this.enabled = on; this.setStatus(this.state === 'listening' ? 'idle' : this.state); }
  setNotice(t) { const n = this.$('notice'); n.textContent = t; n.hidden = !t; }
  setUser(t) { this.$('user-line').textContent = t ? `내가 한 말: "${t}"` : ''; }
  setMission(kiosk, mode, goal) {
    this.$('mission').hidden = !goal;
    this.$('mission-kiosk').textContent = kiosk || '';
    this.$('mission-mode').textContent = mode === 'help' ? '다온이와 함께' : mode === 'real' ? '혼자 해 보기' : '';
    this.$('mission-mode').dataset.mode = mode || '';
    this.$('mission-goal').textContent = goal || '';
  }
  // 지나간 안내를 지운다 (다시 듣기는 남겨 둔다)
  clear() {
    this.stopAudio(); this.token = (this.token || 0) + 1;
    this.$('caption').textContent = ''; this.$('caption-en').textContent = ''; this.setUser('');
    if (this.state === 'speaking') this.setStatus('idle');
  }
  setHint(t) { this.$('caption').dataset.hint = t; }
  // 지금 어느 단계인지 (메뉴 고르기 → 주문 확인 → 결제하기)
  setStages(names, now) {
    const box = this.$('stages'); box.hidden = !names;
    box.replaceChildren(...(names || []).map((name, i) => {
      const e = document.createElement('span');
      e.className = i < now ? 'is-done' : i === now ? 'is-now' : '';
      e.textContent = `${i < now ? '✓' : i + 1} ${name}`;
      return e;
    }));
  }
  // 음성을 준비하는 동안 글자부터 보여 준다
  show(text) {
    this.stopAudio(); this.cancelListening();
    this.$('caption').textContent = text; this.$('caption-en').textContent = '';
    this.setStatus('idle');
    this.token = (this.token || 0) + 1;
    return this.token;
  }

  // 글자와 음성을 항상 같이 낸다. 서버가 음성(mp3 base64)을 주면 그걸, 없으면 브라우저 음성으로 읽는다.
  say(text, { audio, text_en } = {}) {
    if (!text) return;
    this.last = { text, audio, text_en };
    this.play(this.last);
  }
  play({ text, audio, text_en }) {
    this.stopAudio(); this.cancelListening();
    this.$('caption').textContent = text;
    this.$('caption-en').textContent = this.showEnglish && text_en ? text_en : '';
    this.$('caption').classList.remove('pop'); void this.$('caption').offsetWidth; this.$('caption').classList.add('pop');
    this.setStatus('speaking');
    const token = (this.token = (this.token || 0) + 1);
    const done = () => { if (token === this.token && this.state === 'speaking') this.setStatus('idle'); };
    if (audio) {
      this.audio = new Audio(`data:audio/mpeg;base64,${audio}`);
      this.audio.onended = done; this.audio.onerror = done;
      this.audio.play().catch(() => this.speakBrowser(text, done));
    } else this.speakBrowser(text, done);
  }
  speakBrowser(text, done) {
    if (!('speechSynthesis' in window)) { setTimeout(done, 1500); return; }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ko-KR'; u.rate = 0.9;
    const v = speechSynthesis.getVoices().find((x) => x.lang?.startsWith('ko'));
    if (v) u.voice = v;
    u.onend = done; u.onerror = done;
    speechSynthesis.speak(u);
    setTimeout(done, 1500 + text.length * 180); // 음성이 안 나오는 환경 대비
  }
  stopAudio() {
    if (this.audio) { this.audio.pause(); this.audio = null; }
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }
  thinking() { this.setStatus('thinking'); }

  // ---------------- 마이크: 한 번 누르면 시작, 말이 끊기면 저절로 끝 (다시 눌러도 끝)
  // useBrowserSTT=true 면 브라우저 음성 인식(크롬)으로 글자를 바로 얻고, 아니면 녹음 파일을 서버로 보낸다.
  async toggleMic() {
    if (!this.enabled) return;
    if (this.state === 'listening') { this.stopListening(); return; }
    this.stopAudio();
    this.token = (this.token || 0) + 1; // 멈춘 안내 음성의 '끝남' 처리가 듣기 상태를 바꾸지 않게
    try {
      if (this.useBrowserSTT && (window.SpeechRecognition || window.webkitSpeechRecognition)) this.startBrowserSTT();
      else await this.startRecorder();
      this.setStatus('listening');
      this.onListenStart?.();
    } catch (e) {
      this.setStatus('idle');
      this.say('마이크를 쓸 수 없어요. 아래 "글로 쓰기"로 물어봐 주세요.');
    }
  }
  async startRecorder() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const mime = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : {});
    const chunks = [];
    let dropped = false; // 화면이 바뀌어 녹음을 버리는지
    let nothing = false; // 아무 말도 없어서 저절로 꺼졌는지
    const unwatch = this.watchSilence(stream, (spoke) => { nothing = !spoke; this.stopListening(); });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = async () => {
      unwatch();
      stream.getTracks().forEach((t) => t.stop());
      if (dropped) return;
      if (nothing) { this.onSpeech({ text: '' }); return; }
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
      this.thinking();
      this.onSpeech({ audio: b64, audio_mime: blob.type });
    };
    rec.start(); const stop = () => rec.state !== 'inactive' && rec.stop();
    this.rec = { stop, cancel: () => { dropped = true; stop(); } };
  }
  // 소리 크기를 보고 말이 끝났는지 판단한다. 주변 소음은 최근 1.5초 중 가장 조용한 순간으로 어림한다.
  watchSilence(stream, onEnd) {
    let ctx;
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return () => {}; } // 안 되면 직접 눌러서 끝내기
    const mic = ctx.createAnalyser(); mic.fftSize = 2048;
    ctx.createMediaStreamSource(stream).connect(mic);
    const buf = new Float32Array(mic.fftSize);
    const recent = []; let loud = 0; let spoke = false;
    let began = performance.now(); let lastVoice = began;
    const timer = setInterval(() => {
      const now = performance.now();
      if (ctx.state !== 'running') { ctx.resume(); began = now; lastVoice = now; return; }
      mic.getFloatTimeDomainData(buf);
      const level = Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length);
      recent.push(level); if (recent.length > 30) recent.shift();
      loud = level > Math.max(0.01, Math.min(...recent) * 2.5) ? loud + 1 : 0;
      if (loud >= 3) { spoke = true; lastVoice = now; }
      const done = spoke ? now - lastVoice > CONFIG.SILENCE_MS : now - began > CONFIG.NO_SPEECH_MS;
      if (done || now - began > CONFIG.MAX_SPEECH_MS) { clearInterval(timer); onEnd(spoke); }
    }, 50);
    return () => { clearInterval(timer); ctx.close(); };
  }
  startBrowserSTT() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const r = new SR(); r.lang = 'ko-KR'; r.interimResults = true; r.continuous = true;
    let text = '';
    let failed = null;
    r.onerror = (e) => { failed = e.error; };
    let timer = setTimeout(() => this.stopListening(), CONFIG.NO_SPEECH_MS);
    const limit = setTimeout(() => this.stopListening(), CONFIG.MAX_SPEECH_MS);
    r.onresult = (e) => {
      clearTimeout(timer); timer = setTimeout(() => this.stopListening(), CONFIG.SILENCE_MS);
      for (let i = e.resultIndex; i < e.results.length; i += 1) if (e.results[i].isFinal) text += e.results[i][0].transcript;
    };
    r.onend = () => {
      clearTimeout(timer); clearTimeout(limit);
      if (this.state !== 'listening' && this.state !== 'thinking') return;
      if (!text && (failed === 'not-allowed' || failed === 'audio-capture')) { this.say('마이크를 쓸 수 없어요. 아래 "글로 쓰기"로 물어봐 주세요.'); return; }
      this.thinking(); this.setUser(text); this.onSpeech({ text });
    };
    r.start();
    this.rec = { stop: () => r.stop(), cancel: () => { clearTimeout(timer); clearTimeout(limit); r.onend = null; r.abort(); } };
  }
  cancelListening() { const r = this.rec; this.rec = null; r?.cancel(); }
  stopListening() { this.setStatus('thinking'); this.rec?.stop(); this.rec = null; }

  // ---------------- 끝난 뒤 버튼
  showAfter(buttons) {
    const box = this.$('after'); box.replaceChildren();
    for (const [label, fn] of buttons) { const b = document.createElement('button'); b.className = 'after-btn'; b.textContent = label; b.onclick = fn; box.append(b); }
    box.hidden = !buttons.length;
    document.querySelector('.right').classList.toggle('is-after', buttons.length > 0);
  }
}
