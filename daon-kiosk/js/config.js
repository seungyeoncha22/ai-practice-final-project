// 설정. 주소창 뒤에 ?mock=1 / ?debug=1 / ?en=1 을 붙여도 바꿀 수 있다.
const q = new URLSearchParams(location.search);

export const CONFIG = {
  // 류연주 님 서버 주소
  SERVER_URL: q.get('server') || 'http://localhost:8000/chat',
  // 'auto': 서버가 안 되면 가짜 응답 / 'always': 항상 가짜 응답 / 'never': 서버만
  MOCK: q.get('mock') === '1' ? 'always' : q.get('mock') === '0' ? 'never' : 'auto',
  // 발표용 영어 자막 (서버가 text_en 을 줄 때만 보임)
  SHOW_ENGLISH: q.get('en') === '1',
  // 상태 JSON 확인·복사 패널
  DEBUG: q.get('debug') === '1',
  // 서버 응답 대기 시간
  TIMEOUT_MS: 60000,
};
