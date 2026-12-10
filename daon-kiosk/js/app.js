// 시작 화면(키오스크·모드·미션 고르기), 키오스크 엔진과 다온이(서버) 연결.
import { CONFIG } from './config.js';
import { createKiosk } from './engine.js';
import { mockReply } from './mock.js';
import { Panel } from './panel.js';

const KIOSKS = [
  { id: 'cafe', label: '카페', emoji: '☕', words: /카페|커피|라떼|음료/ },
  { id: 'fastfood', label: '패스트푸드', emoji: '🍔', words: /버거|햄버거|패스트|패스트푸드|치킨/ },
  { id: 'train', label: '기차표', emoji: '🚆', words: /기차|열차|표|ktx|철도|역/i },
];
const MODES = [
  { id: 'help', label: '도움 모드', sub: '막히면 다온이가 도와드려요', words: /도움|도와|연습|힌트/ },
  { id: 'real', label: '실전 모드', sub: '혼자 해 보고, 끝나면 같이 돌아봐요', words: /실전|혼자|진짜/ },
];
const LEVELS = [{ id: '쉬움', words: /쉬|쉽|처음/ }, { id: '보통', words: /보통|중간/ }, { id: '어려움', words: /어려|어렵|힘든/ }];

const app = {
  kioskEl: document.getElementById('kiosk'),
  sessionId: Math.random().toString(36).slice(2),
  pick: { kiosk: null, mode: null, mission: null },
  data: {}, engine: null, hint: 1, phase: 'task', seq: 0, shown: 0, busy: false,
  samples: {}, lastReq: null, lastRes: null, usingMock: CONFIG.MOCK === 'always',
};

const panel = new Panel({
  showEnglish: CONFIG.SHOW_ENGLISH,
  onSpeech: (s) => handleSpeech(s),
  onText: (t) => handleSpeech({ text: t }),
});
panel.useBrowserSTT = app.usingMock;
panel.onListenStart = () => app.engine?.activity(); // 다온이에게 말하면 1분 타이머도 처음부터

// ============================================================ 시작 화면
function launcher(step) {
  app.step = step;
  const el = document.createElement('div');
  el.className = 'launcher';
  const title = document.createElement('h1');
  const grid = document.createElement('div'); grid.className = 'launch-grid';
  const card = (label, sub, emoji, onClick, id) => {
    const b = document.createElement('button'); b.className = 'launch-card'; b.dataset.btn = id;
    b.innerHTML = `<span class="lc-emoji">${emoji || ''}</span><span class="lc-label">${label}</span>${sub ? `<span class="lc-sub">${sub}</span>` : ''}`;
    b.onclick = onClick; return b;
  };
  if (step === 'kiosk') {
    title.textContent = '어떤 키오스크를 연습할까요?';
    KIOSKS.forEach((k) => grid.append(card(k.label, null, k.emoji, () => chooseKiosk(k.id), `pick_${k.id}`)));
    panel.say('안녕하세요, 다온이에요. 오늘은 어떤 가게에서 연습해 볼까요? 카페, 햄버거 가게, 기차표 중에 골라 주세요.');
  } else if (step === 'mode') {
    title.textContent = '어떻게 연습할까요?';
    MODES.forEach((m) => grid.append(card(m.label, m.sub, m.id === 'help' ? '🙋' : '💪', () => chooseMode(m.id), `pick_${m.id}`)));
    panel.say('도움 모드는 막히면 제가 도와드리고, 실전 모드는 혼자 해 보는 거예요. 어떤 걸로 할까요?');
  } else {
    title.textContent = '어떤 주문을 해 볼까요?';
    app.data[app.pick.kiosk].missions.forEach((m) => grid.append(card(m.level, m.goal, { 쉬움: '🌱', 보통: '🌿', 어려움: '🌳' }[m.level], () => chooseMission(m), `pick_${m.level}`)));
    panel.say('쉬움, 보통, 어려움 중에 골라 주세요.');
  }
  el.append(title, grid);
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
function chooseMission(m) { app.pick.mission = m; startSession(); }

// 시작 화면에서 말로 고르기 ("햄버거", "실전", "쉬운 거")
function pickBySpeech(text) {
  const t = text || '';
  if (app.step === 'kiosk') { const k = KIOSKS.find((x) => x.words.test(t)); if (k) return chooseKiosk(k.id); }
  if (app.step === 'mode') { const m = MODES.find((x) => x.words.test(t)); if (m) return chooseMode(m.id); }
  if (app.step === 'mission') {
    const l = LEVELS.find((x) => x.words.test(t));
    if (l) return chooseMission(app.data[app.pick.kiosk].missions.find((m) => m.level === l.id));
  }
  panel.say('잘 못 알아들었어요. 화면의 큰 버튼을 눌러도 돼요.');
}

// ============================================================ 연습 시작
function startSession() {
  app.engine?.stop();
  const data = app.data[app.pick.kiosk];
  app.hint = 1; app.phase = 'task'; app.lastLog = null; panel.showAfter([]); panel.setUser('');
  panel.setMission(`${data.emoji} ${data.name}`, app.pick.mode, app.pick.mission.goal);
  app.engine = createKiosk(app.kioskEl, data, {
    mode: app.pick.mode, mission: app.pick.mission,
    hooks: {
      onEvent: (event, extra) => sendEvent(event, extra),
      onScreen: () => { app.hint = 1; },
      onFinish: (log) => finishSession(log),
    },
  });
  app.engine.start();
  panel.setEnabled(app.pick.mode === 'help');
  sendEvent('session_start', {}, { force: true });
}

function finishSession(log) {
  app.lastLog = log;
  if (app.pick.mode === 'help') {
    const r = app.engine.checkMission();
    sendEvent('goal_done', { result: r, session_log: log });
  } else {
    app.phase = 'review';
    panel.setEnabled(true);
    sendEvent('session_log', { session_log: log }, { force: true });
  }
  panel.showAfter([
    ['🔁 같은 연습 다시', () => startSession()],
    ...(app.pick.mode === 'help' ? [['💪 실전 모드로 해 보기', () => { app.pick.mode = 'real'; startSession(); }]] : [['🙋 도움 모드로 연습', () => { app.pick.mode = 'help'; startSession(); }]]),
    ['🏠 다른 연습 고르기', () => { app.engine?.stop(); app.engine = null; panel.setMission(); panel.showAfter([]); panel.setEnabled(true); launcher('kiosk'); }],
  ]);
}

// ============================================================ 다온이(서버)에게 보내기
function shouldSend(event) {
  if (event === 'launcher_speech') return true;
  if (app.pick.mode === 'help') return true;
  // 실전 모드: 진행 중에는 말하지 않고, 끝난 뒤 돌아보기만
  return event === 'session_log' || (event === 'user_speech' && app.phase === 'review');
}

async function sendEvent(event, extra = {}, { force = false } = {}) {
  if (!force && !shouldSend(event)) return;
  if (event === 'session_start' && app.pick.mode === 'real') { panel.say('실전 모드예요. 이번엔 혼자 해 보세요. 다 끝나면 같이 돌아봐요.'); return; }
  // 사용자 말에 대한 답을 기다리는 중이면 30초 힌트는 건너뜀
  if (app.busy && event === 'idle') return;

  const snap = app.engine ? app.engine.snapshot() : {};
  const payload = {
    session_id: app.sessionId, event, phase: app.phase, hint_level: app.hint,
    english_caption: CONFIG.SHOW_ENGLISH, user_said: null, audio: null, ...snap, ...extra,
  };
  if (event === 'launcher_speech') payload.screen = 'launcher';
  const seq = ++app.seq;
  app.samples[event] = { ...payload, audio: payload.audio ? '<base64 생략>' : null };
  app.lastReq = payload; renderDebug();

  if (event === 'user_speech' || event === 'launcher_speech') { app.busy = true; panel.thinking(); }
  let res;
  try { res = await callServer(payload); } finally { if (event === 'user_speech' || event === 'launcher_speech') app.busy = false; }
  app.lastRes = { ...res, audio: res.audio ? '<base64 생략>' : null }; renderDebug();
  if (seq < app.shown) return; // 더 최근 응답이 이미 나옴
  app.shown = seq;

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
  if (typeof res.hint_level === 'number') app.hint = Math.max(1, Math.min(3, res.hint_level));
  for (const a of res.actions || []) if (a.type === 'highlight') app.engine?.highlight(a.id);
  if (res.text) panel.say(res.text, { audio: res.audio, text_en: res.text_en });
  else panel.setStatus('idle');
}

async function callServer(payload) {

  if (app.usingMock) {
    return mockReply(payload);
  }

  const ctrl = new AbortController();

  const timer = setTimeout(
    () => ctrl.abort(),
    CONFIG.TIMEOUT_MS
  );

  try {
    const response = await fetch(CONFIG.SERVER_URL, {
      method: 'POST',

      headers: {
        'Content-Type': 'application/json'
      },

      body: JSON.stringify(payload),

      signal: ctrl.signal
    });

    if (!response.ok) {

      const errorBody = await response.text();

      throw new Error(
        `HTTP ${response.status}: ${errorBody}`
      );
    }

    const result = await response.json();

    console.log('다온이 서버 응답:', {
      ...result,
      audio: result.audio ? '[audio]' : null
    });

    return result;

  } catch (error) {

    const message =
      error.name === 'AbortError'
        ? '서버 응답 시간 초과'
        : error.message;

    console.error('다온이 서버 오류:', message);

    if (CONFIG.MOCK === 'never') {
      return {
        text: '다온이와 연결하지 못했어요. 다시 시도해 주세요.',
        audio: null,
        actions: [],
        error: message
      };
    }

    app.usingMock = true;
    panel.useBrowserSTT = true;
    renderDebug();

    return mockReply(payload);

  } finally {
    clearTimeout(timer);
  }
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
document.getElementById('dbg-idle').onclick = () => app.engine && (app.engine.idle = (app.engine.data.idle_hint_sec || 30) - 2);
document.getElementById('dbg-reset').onclick = () => app.engine && (app.engine.idle = (app.engine.data.reset_sec || 60) - 2);

window.daon = app; // 시험용
renderDebug();
launcher('kiosk');
