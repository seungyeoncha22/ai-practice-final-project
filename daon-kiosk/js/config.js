const q = new URLSearchParams(location.search);

export const CONFIG = {

  SERVER_URL:
    q.get('server') ||
    (location.port === '5500'
      ? 'http://127.0.0.1:8000/chat'
      : '/chat'),

  MOCK:
    q.get('mock') === '1'
      ? 'always'
      : q.get('mock') === '0'
        ? 'never'
        : 'auto',

  SHOW_ENGLISH: q.get('en') === '1',

  DEBUG: q.get('debug') === '1',

  TIMEOUT_MS: 60000,
};
