const q = new URLSearchParams(location.search);

export const CONFIG = {

  SERVER_URL: q.get('server') || (
  window.location.port === '5500'
    ? 'http://127.0.0.1:8000/chat'
    : '/chat'
),

  MOCK:
    q.get('mock') === '1'
      ? 'always'
      : q.get('mock') === '0'
        ? 'never'
        : 'auto',

  SHOW_ENGLISH: q.get('en') === '1',

  DEBUG: q.get('debug') === '1',

  TIMEOUT_MS: 60000,

  // 말이 이만큼 끊기면 다 말한 것으로 보고 대답한다 (밀리초)
  SILENCE_MS: Number(q.get('silence')) || 2500,
  // 마이크를 켜고 이만큼 아무 말이 없으면 끈다
  NO_SPEECH_MS: 8000,
  // 한 번에 말할 수 있는 최대 시간
  MAX_SPEECH_MS: 30000,
};
