// 시작 화면(키오스크·모드·미션 고르기), 키오스크 엔진과 다온이(서버) 연결.
import { CONFIG } from './config.js';
import { createKiosk } from './engine.js';
import { mockReply } from './mock.js';
import { Panel } from './panel.js';
import { beep, kioskVoice } from './sound.js';

const KIOSKS = [
  { id: 'cafe', label: '카페', emoji: '☕', words: /카페|커피|라떼|음료/ },
  { id: 'fastfood', label: '햄버거 가게', emoji: '🍔', words: /버거|햄버거|패스트|패스트푸드|치킨/ },
  { id: 'train', label: '기차표', emoji: '🚆', words: /기차|열차|표|ktx|철도|역/i },
];
const MODES = [
  { id: 'help', label: '다온이와 함께', sub: '막히면 다온이가 도와드려요', words: /도움|도와|함께|같이|다온|힌트/ },
  { id: 'real', label: '혼자 해 보기', sub: '혼자 해 보고, 끝나면 같이 돌아봐요', words: /실전|혼자|진짜/ },
];
const LEVELS = [{ id: '쉬움', words: /쉬|쉽|처음/ }, { id: '보통', words: /보통|중간/ }, { id: '어려움', words: /어려|어렵|힘든/ }];
// 고르는 말이 아니라 묻는 말일 수 있으면 다온이가 판단한다 ("보통 밑에 뭐라고 적혀 있어?")
const ASKING = /뭐|뭔|무엇|무슨|어떤|어떻게|어느|왜|설명|알려|가르|차이|적혀|적힌|써\s?있|쓰여|읽어|말고|아니|모르|싫|까요|나요|가요|인지|건지|어려워|어렵네|\?/;

const app = {
  kioskEl: document.getElementById('kiosk'),
  sessionId: Math.random().toString(36).slice(2),
  pick: { kiosk: null, mode: null, mission: null },
  data: {}, engine: null, hint: 1, phase: 'task', seq: 0, shown: 0, busy: false,
  history: [], asked: 0, errorCode: null, sttBroken: false,
  samples: {}, lastReq: null, lastRes: null, usingMock: CONFIG.MOCK === 'always',
};

const panel = new Panel({
  showEnglish: CONFIG.SHOW_ENGLISH,
  onSpeech: (s) => handleSpeech(s),
  onText: (t) => handleSpeech({ text: t }),
});
panel.useBrowserSTT = app.usingMock;
panel.onListenStart = () => app.engine?.activity(); // 다온이에게 말하면 초기화 타이머도 처음부터

// ============================================================ 시작 화면
function launcher(step) {
  app.step = step;
  panel.setHint(''); panel.setStages(null);
  const el = document.createElement('div');
  el.className = 'launcher';
  const title = document.createElement('h1');
  const grid = document.createElement('div'); grid.className = 'launch-grid';
  const cards = [];
  const card = (label, sub, emoji, onClick, id) => {
    cards.push({ id, label, detail: sub || null });
    const b = document.createElement('button'); b.className = 'launch-card'; b.dataset.btn = id;
    b.innerHTML = `<span class="lc-emoji">${emoji || ''}</span><span class="lc-label">${label}</span>`;
    b.onclick = onClick; return b;
  };
  if (step === 'kiosk') {
    title.textContent = '어떤 키오스크를 연습할까요?';
    KIOSKS.forEach((k) => grid.append(card(k.label, null, k.emoji, () => chooseKiosk(k.id), `pick_${k.id}`)));
    speak('안녕하세요, 다온이에요. 오늘은 어떤 가게에서 연습해 볼까요? 카페, 햄버거 가게, 기차표 중에 골라 주세요.');
  } else if (step === 'mode') {
    title.textContent = '어떻게 연습할까요?';
    MODES.forEach((m) => grid.append(card(m.label, m.sub, m.id === 'help' ? '🙋' : '💪', () => chooseMode(m.id), `pick_${m.id}`)));
    speak('다온이와 함께 하면 막힐 때 제가 도와드려요. 혼자 해 보기는 실제처럼 혼자 하고, 끝나면 같이 돌아봐요. 어떤 걸로 할까요?');
  } else {
    title.textContent = '얼마나 어렵게 해 볼까요?';
    app.data[app.pick.kiosk].missions.forEach((m) => grid.append(card(m.level, m.goal, { 쉬움: '🌱', 보통: '🌿', 어려움: '🌳' }[m.level], () => chooseMission(m), `pick_${m.level}`)));
    speak('쉬움, 보통, 어려움 중에 골라 주세요.');
  }
  el.append(title, grid);
  const where = cards.length === 2 ? ['위쪽', '아래쪽'] : ['위쪽', '가운데', '아래쪽'];
  app.launch = { title: title.textContent, cards: cards.map((c, i) => ({ ...c, position: where[i] })) };
  if (step !== 'kiosk') {
    const back = document.createElement('button'); back.className = 'launch-back'; back.textContent = '◀ 이전';
    back.onclick = () => launcher(step === 'mode' ? 'kiosk' : 'mode'); el.append(back);
  }
  app.kioskEl.replaceChildren(el);
}

async function loadData(id) {
  if (!app.data[id]) app.data[id] = await (await fetch(`data/${id}.json`)).json();
  return app.data[id];
}
async function chooseKiosk(id) { app.pick.kiosk = id; await loadData(id); launcher('mode'); }
function chooseMode(id) { app.pick.mode = id; launcher('mission'); }
function chooseMission(m) { app.pick.mission = m; briefing(); }

// 시작하기 전에 무엇을 할지 크게 보여 주고 읽어 준다
function briefing() {
  const data = app.data[app.pick.kiosk]; const m = app.pick.mission;
  app.step = 'brief';
  const make = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; };
  const el = make('div', 'launcher brief');
  const title = make('h1', '', data.type === 'train' ? '이렇게 표를 사 볼게요' : '이렇게 주문해 볼게요');
  const list = make('div', 'brief-list');
  for (const [emoji, text] of m.brief) {
    const row = make('div', 'brief-row'); row.append(make('span', 'brief-emoji', emoji), make('span', '', text)); list.append(row);
  }
  const read = () => speak(`${title.textContent}. ${m.goal}. 준비되셨으면 시작하기를 눌러 주세요.`);
  const button = (id, cls, text, fn) => { const b = make('button', cls, text); b.dataset.btn = id; b.onclick = fn; return b; };
  const sub = make('div', 'brief-sub');
  sub.append(button('brief_back', 'brief-btn', '다른 것 고르기', () => launcher('mission')), button('brief_replay', 'brief-btn', '다시 듣기', read));
  el.append(title, list, button('brief_start', 'brief-start', '시작하기', startSession), sub);
  app.launch = { title: title.textContent, cards: [
    { id: 'brief_start', label: '시작하기', detail: m.goal, position: '아래쪽' },
    { id: 'brief_replay', label: '다시 듣기', detail: null, position: '아래쪽 오른쪽' },
    { id: 'brief_back', label: '다른 것 고르기', detail: null, position: '아래쪽 왼쪽' }] };
  app.kioskEl.replaceChildren(el);
  read();
}

// 시작 화면에서 말로 고르기 ("햄버거", "실전", "쉬운 거")
function pickBySpeech(text) {
  const t = (text || '').trim();
  if (ASKING.test(t) || t.length > 20) { sendEvent('launcher_chat', { user_said: t }); return; }
  if (app.step === 'kiosk') { const k = KIOSKS.find((x) => x.words.test(t)); if (k) return chooseKiosk(k.id); }
  if (app.step === 'mode') { const m = MODES.find((x) => x.words.test(t)); if (m) return chooseMode(m.id); }
  if (app.step === 'mission') {
    const l = LEVELS.find((x) => x.words.test(t));
    if (l) return chooseMission(app.data[app.pick.kiosk].missions.find((m) => m.level === l.id));
  }
  if (app.step === 'brief') {
    const id = /다시|한\s?번 더/.test(t) ? 'brief_replay' : /다른|이전|뒤로/.test(t) ? 'brief_back' : /시작|네|응|좋아|할게|해\s?볼게|준비/.test(t) ? 'brief_start' : null;
    if (id) { app.kioskEl.querySelector(`[data-btn=${id}]`).click(); return; }
  }
  // 고르는 말이 아니면 다온이에게 물어본다
  sendEvent('launcher_chat', { user_said: t });
}

// 화면이 넘어가면 지나간 안내를 지운다. 말하는 중이거나 답을 기다리는 중이면 그대로 둔다.
function clearOld() {
  if (app.phase === 'task' && !['listening', 'thinking'].includes(panel.state)) panel.clear();
}

// 키오스크 안내 음성. 다온이가 말하는 중이면 끝난 뒤에, 아직 같은 화면일 때만 낸다.
async function sayFromKiosk(text, screen) {
  for (let i = 0; i < 25 && panel.state === 'speaking'; i += 1) await new Promise((r) => setTimeout(r, 200));
  if (panel.state === 'idle' && app.engine?.screen === screen) kioskVoice(text);
}

// 정해진 안내 문장을 다온이 목소리로 읽는다. 한 번 만든 음성은 다시 쓴다.
const voices = new Map();
async function speak(text) {
  if (app.usingMock || !navigator.userActivation?.hasBeenActive) { panel.say(text); return; }
  const token = panel.show(text);
  if (!voices.has(text)) {
    try {
      const r = await fetch(CONFIG.SERVER_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'narrate', narration: text }), signal: AbortSignal.timeout(6000) });
      const { audio } = await r.json();
      if (audio) voices.set(text, audio);
    } catch { /* 브라우저 음성으로 읽는다 */ }
  }
  if (panel.token === token && panel.state === 'idle') panel.say(text, { audio: voices.get(text) });
}

// ============================================================ 연습 시작
function startSession() {
  app.engine?.stop();
  const data = app.data[app.pick.kiosk];
  app.hint = 1; app.phase = 'task'; app.lastLog = null; app.history = []; app.asked = 0; panel.showAfter([]); panel.setUser('');
  panel.setHint(app.pick.mode === 'help' ? '궁금하면 아래 말하기를 누르고 물어보세요' : '혼자 해 보세요. 끝나면 같이 돌아봐요');
  panel.setMission(`${data.emoji} ${data.name}`, app.pick.mode, app.pick.mission.goal);
  app.engine = createKiosk(app.kioskEl, data, {
    mode: app.pick.mode, mission: app.pick.mission,
    hooks: {
      onEvent: (event, extra) => sendEvent(event, extra),
      isHeld: () => panel.state === 'speaking',
      onScreen: () => {
        app.hint = 1; app.asked = 0;
        panel.setStages(app.pick.mode === 'help' && app.engine && !app.engine.ownProgress ? app.engine.stages : null, app.engine?.stageOf());
        clearOld();
      },
      onPopup: () => clearOld(),
      onPress: (id) => { beep(); if (/^(tab_|page_|item_|banner)/.test(id)) clearOld(); },
      onWarn: () => { if (!app.busy && panel.state !== 'listening') speak('10초 뒤에 처음 화면으로 돌아가요. 화면을 한 번 눌러 주세요.'); },
      onVoice: (text, screen) => sayFromKiosk(text, screen),
      onFinish: (log) => finishSession(log),
    },
  });
  app.step = 'run';
  app.engine.start();
  panel.setEnabled(app.pick.mode === 'help');
  sendEvent('session_start', {}, { force: true });
}

function finishSession(log) {
  app.lastLog = log;
  app.phase = 'review'; // 이제부터 다온이에게 하는 말은 돌아보기 대화
  if (app.pick.mode === 'help') {
    const r = app.engine.checkMission();
    sendEvent('goal_done', { result: r, session_log: log });
  } else {
    panel.setEnabled(true);
    sendEvent('session_log', { session_log: log }, { force: true });
  }
  panel.showAfter([
    ['🔁 같은 연습 다시', () => startSession()],
    ...(app.pick.mode === 'help' ? [['💪 혼자 해 보기', () => { app.pick.mode = 'real'; startSession(); }]] : [['🙋 다온이와 함께 하기', () => { app.pick.mode = 'help'; startSession(); }]]),
    ['🏠 다른 연습 고르기', () => { app.engine?.stop(); app.engine = null; panel.setMission(); panel.showAfter([]); panel.setEnabled(true); launcher('kiosk'); }],
  ]);
}

// ============================================================ 다온이(서버)에게 보내기
function shouldSend(event) {
  if (event === 'launcher_speech' || event === 'launcher_chat') return true;
  if (app.pick.mode === 'help') return true;
  // 실전 모드: 진행 중에는 말하지 않고, 끝난 뒤 돌아보기만
  return event === 'session_log' || (event === 'user_speech' && app.phase === 'review');
}

async function sendEvent(event, extra = {}, { force = false } = {}) {
  if (!force && !shouldSend(event)) return;
  if (event === 'session_start' && app.pick.mode === 'real') { speak('이번엔 혼자 해 보세요. 다 끝나면 같이 돌아봐요.'); return; }
  // 사용자 말에 대한 답을 기다리는 중이면 30초 힌트는 건너뜀
  if ((app.busy || panel.state === 'listening') && event === 'idle') return;
  const isSpeech = ['user_speech', 'launcher_speech', 'launcher_chat'].includes(event);

  const snap = app.engine ? app.engine.snapshot() : {};
  const payload = {
    session_id: app.sessionId, event, phase: app.phase, hint_level: app.hint,
    english_caption: CONFIG.SHOW_ENGLISH, user_said: null, audio: null, history: app.history.slice(-8),
    // 같은 화면에서 두 번째 질문부터는 더 구체적인 도움을 청하는 것으로 본다
    stuck_again: event === 'user_speech' && app.asked > 0, ...snap, ...extra,
  };
  if (event === 'user_speech') app.asked += 1;
  if (event.startsWith('launcher_')) {
    payload.screen = 'launcher'; payload.phase = 'task';
    payload.screen_title = app.launch.title; payload.visible_buttons = app.launch.cards;
  }
  const seq = ++app.seq;
  app.samples[event] = { ...payload, audio: payload.audio ? '<base64 생략>' : null };
  app.lastReq = payload; renderDebug();

  const engine = app.engine; const step = app.step;
  const place = () => `${app.engine?.screen}/${app.engine?.popup?.text || ''}`; const at = place();
  if (isSpeech) { app.busy = true; panel.thinking(); }
  let res;
  try { res = await callServer(payload); } finally { if (isSpeech) app.busy = false; }
  app.lastRes = { ...res, audio: res.audio ? '<base64 생략>' : null }; renderDebug();
  if (app.engine !== engine) { if (isSpeech && panel.state === 'thinking') panel.setStatus('idle'); return; } // 그 사이 다른 연습으로 넘어감
  const isEnd = event === 'goal_done' || event === 'session_log';
  if (!isSpeech && !isEnd && (seq < app.shown || app.busy || panel.state === 'listening')) return; // 말하는 중이거나 답을 기다리는 중이면 끼어들지 않음
  if ((event === 'idle' || event === 'popup') && place() !== at) return; // 이미 다음 화면으로 넘어감
  app.shown = Math.max(app.shown, seq);
  noteError(res);

  if (res.user_text) panel.setUser(res.user_text);
  if (event === 'launcher_speech') {
    if (res.user_text) {
      panel.setStatus('idle');
      pickBySpeech(res.user_text);
    } else if (res.text) {
      panel.say(res.text, { audio: res.audio, text_en: res.text_en });
    } else {
      panel.setStatus('idle');
    }
    return;
  }
  const choice = (res.actions || []).find((a) => a.type === 'launcher_choose');
  if (choice) {
    panel.setStatus('idle');
    if (app.step === step) app.kioskEl.querySelector(`[data-btn="${CSS.escape(choice.id)}"]`)?.click();
    return;
  }
  if (isEnd && res.text && !res.error_code) app.history.push({ role: 'assistant', text: res.text.slice(0, 500) });
  if (isSpeech && res.user_text && res.text && !res.error_code) {
    app.history.push({ role: 'user', text: res.user_text.slice(0, 500) }, { role: 'assistant', text: res.text.slice(0, 500) });
    app.history = app.history.slice(-8);
  }
  if (event !== 'launcher_chat' && typeof res.hint_level === 'number') app.hint = Math.max(1, Math.min(3, res.hint_level));
  for (const a of res.actions || []) if (a.type === 'highlight') app.engine?.highlight(a.id);
  if (res.text) panel.say(res.text, { audio: res.audio, text_en: res.text_en });
  else panel.setStatus('idle');
}

// 실패 원인을 작은 글씨로 보여 주고, 서버 음성 인식이 안 되면 크롬 음성 인식으로 바꾼다.
function noteError(res) {
  app.errorCode = res.error_code || null;
  if (app.errorCode?.startsWith('stt:')) app.sttBroken = true;
  panel.useBrowserSTT = app.usingMock || app.sttBroken || app.errorCode === 'offline';
  const why = {
    offline: '서버에 연결할 수 없음 (server.py가 켜져 있는지 확인)',
    no_api_key: 'OpenAI API 키가 없음 (.env 확인)',
    invalid_api_key: 'OpenAI API 키가 잘못됨 (.env 확인)',
    insufficient_quota: 'OpenAI 크레딧 부족 (결제·잔액 확인)',
    model_not_found: '이 키로는 쓸 수 없는 모델 (.env 확인)',
    timeout_or_network: 'OpenAI 응답이 늦음 (인터넷 확인)',
  };
  const key = app.errorCode?.split(':').pop();
  panel.setNotice(key ? `⚠ ${why[key] || `서버 오류: ${app.errorCode}`}` : '');
}

async function callServer(payload) {
  if (!app.usingMock) {
    try {
      const r = await fetch(CONFIG.SERVER_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(CONFIG.TIMEOUT_MS) });
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${await r.text()}`);
      const result = await r.json();
      console.log('다온이 서버 응답:', { ...result, audio: result.audio ? '[audio]' : null });
      return result;
    } catch (e) {
      console.warn('서버 연결 실패:', e.message);
      if (CONFIG.MOCK === 'never') return { text: '지금 다온이와 연결이 안 돼요. 잠시 후 다시 해 주세요.', actions: [], error_code: 'offline' };
      // 이번 한 번만 가짜 응답을 쓰고, 다음에는 다시 서버를 부른다
      if (payload.audio) return { text: '방금 말씀을 못 들었어요. 한 번 더 말씀해 주세요.', actions: [], error_code: 'offline' };
      return { ...mockReply(payload), error_code: 'offline' };
    }
  }
  return mockReply(payload);
}

function handleSpeech({ text, audio, audio_mime }) {
  if (!audio && !(text || '').trim()) { panel.setStatus('idle'); panel.say('잘 못 들었어요. 다시 한 번 말씀해 주세요.'); return; }
  if (!app.engine) { // 시작 화면
    if (text && app.usingMock) { pickBySpeech(text); panel.setStatus('idle'); return; }
    sendEvent('launcher_speech', { user_said: text || null, audio: audio || null, audio_mime: audio_mime || null });
    return;
  }
  app.engine.activity();
  const review = app.phase === 'review' && app.lastLog ? { session_log: app.lastLog } : {};
  sendEvent('user_speech', {
    user_said: text || null, audio: audio || null, audio_mime: audio_mime || null, ...review,
  });
}

// ============================================================ 디버그 패널 (?debug=1): 상태 JSON 확인·복사
function renderDebug() {
  const d = document.getElementById('debug');
  if (!CONFIG.DEBUG) { d.hidden = true; return; }
  d.hidden = false;
  document.getElementById('dbg-mode').textContent = app.usingMock ? '가짜 응답 사용 중 (서버 연결 안 됨)' : `서버: ${CONFIG.SERVER_URL}`;
  document.getElementById('dbg-req').textContent = JSON.stringify(app.lastReq, null, 2);
  document.getElementById('dbg-res').textContent = JSON.stringify(app.lastRes, null, 2);
  document.getElementById('dbg-events').textContent = Object.keys(app.samples).join(', ') || '없음';
}
document.getElementById('dbg-copy').onclick = () => navigator.clipboard.writeText(JSON.stringify(app.samples, null, 2));
document.getElementById('dbg-idle').onclick = () => app.engine && (app.engine.idle = (app.engine.data.idle_hint_sec || 15) - 2);
document.getElementById('dbg-reset').onclick = () => app.engine && (app.engine.idle = (app.engine.data.reset_sec || 30) - 2);

// 듣는 중이거나 답을 기다리는 동안에는 30초 초기화 타이머를 멈춰 둔다
setInterval(() => { if (panel.state === 'listening' || app.busy) app.engine?.activity(); }, 1000);

window.daon = app; // 시험용
renderDebug();
launcher('kiosk');
