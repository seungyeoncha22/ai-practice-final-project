# 다온이와 키오스크 연습 — 화면·키오스크 엔진 (차승연 담당분)

왼쪽은 실제처럼 동작하는 연습용 키오스크(카페·햄버거 가게·기차표), 오른쪽은 도우미 다온이 패널입니다.
서버(류연주 담당)가 없어도 **가짜 응답 모드**로 모든 화면과 흐름을 시험할 수 있습니다.

## 1. 실행

```bash
cd daon-kiosk
python -m http.server 5500 --bind 127.0.0.1
```

| 주소 | 용도 |
|---|---|
| `http://localhost:5500/?mock=1` | 서버 없이 가짜 응답으로 실행 (음성 인식은 크롬 내장 기능 사용) |
| `http://localhost:5500/` | 서버(`http://localhost:8000/chat`)에 연결, 안 되면 자동으로 가짜 응답 |
| `http://localhost:5500/?debug=1` | 오른쪽 아래에 보낸·받은 JSON 표시, 사건별 샘플 복사, 힌트·초기화 바로 보기 버튼 |
| `http://localhost:5500/?en=1` | 발표용 영어 자막 표시 (서버가 `text_en`을 줄 때) |
| `?server=http://주소/chat` | 서버 주소 바꾸기 |

- 마이크는 `localhost`에서만 허용되므로 반드시 위처럼 띄워서 쓰세요. 파일을 더블클릭해서 열면 동작하지 않습니다.
- 크롬을 권장합니다.

## 2. 폴더

```
daon-kiosk/
├ index.html          화면 틀 (왼쪽 키오스크 + 오른쪽 패널)
├ css/style.css       디자인
├ js/config.js        서버 주소, 가짜 응답 사용 여부
├ js/engine.js        키오스크 엔진: 화면, 타이머, 사건, 다음 단계 계산, 미션 판정
├ js/panel.js         오른쪽 패널: 큰 글자 + 음성 동시 출력, 마이크
├ js/app.js           시작 화면(키오스크·모드·미션 고르기), 서버 호출
├ js/sound.js         터치음, 키오스크 안내 음성
├ js/mock.js          서버가 없을 때 쓰는 가짜 응답
└ data/
   ├ cafe.json        다온 커피: 8개 탭, 59개 메뉴, 옵션 8종, 미션 3개
   ├ fastfood.json    다온 버거: 10개 탭, 66개 메뉴, 세트 구성, 팝업 2종, 미션 3개
   └ train.json       다온 철도: 역 36개, 열차 3종, 인원 4종, 좌석 배치, 미션 3개
```

## 3. 동작 규칙 (팀에서 정한 것)

| 항목 | 내용 |
|---|---|
| 모드 | 도움 모드(화면에는 '다온이와 함께') / 실전 모드(화면에는 '혼자 해 보기') |
| 화면 원칙 | 왼쪽 키오스크는 실제 용어·흐름 그대로, 쉬운 설명은 오른쪽 다온이가 담당 |
| 15초 동안 터치·질문 없음 | 도움 모드에서만 다온이 힌트 (`idle` 사건). 힌트 단계 1 → 2 → 3 |
| 30초 동안 터치·질문 없음 | 두 모드 모두 장바구니 비우고 처음 화면으로 (실제 키오스크와 같음). 경고 팝업 없음 |
| 남은 15초부터 | 키오스크 위쪽에 "⏱ N초 후 처음 화면으로 돌아갑니다" 표시 |
| 시간이 0으로 | 키오스크 버튼 터치, 또는 다온이에게 말하기 |
| 다온이의 화면 조작 | 버튼 깜빡임(강조)만. 대신 누르거나 초기화하지 않음 |
| 출력 | 다온이의 모든 말은 큰 글자와 음성이 동시에 나옴 |
| 실전 모드 | 진행 중에는 다온이가 말하지 않고 마이크도 꺼짐. 끝나면 기록을 보고 돌아보기 대화 |

## 4. 서버 연결 규격 (류연주 님 서버가 맞춰야 할 것)

### 화면 → 서버: `POST /chat`

```json
{
  "session_id": "k3j2h1",
  "event": "idle",
  "phase": "task",
  "hint_level": 2,
  "kiosk": "fastfood", "kiosk_name": "다온 버거", "mode": "help",
  "screen": "menu", "screen_title": "메뉴를 골라 주세요",
  "popup": null,
  "visible_buttons": [
    {"id": "tab_버거", "label": "버거", "position": "위쪽 왼쪽"},
    {"id": "item_squid_ring", "label": "오징어링", "position": "가운데 오른쪽", "state": "품절"}
  ],
  "goal": "새우버거 세트를 음료는 제로콜라로 바꿔서 매장에서 드세요",
  "next_step": {"id": "tab_버거", "label": "버거", "position": "위쪽 왼쪽", "why": "새우버거는 버거 탭에 있음"},
  "seconds_idle": 30,
  "place": "dine_in", "cart": [], "cart_total": 0, "current_tab": "추천 1쪽",
  "pending_item": null,
  "all_menu_names": ["새우버거 — 버거 탭 2쪽", "오징어링 — 사이드 탭 1쪽 (품절)", "..."],
  "user_said": null, "audio": null, "audio_mime": null
}
```

| 필드 | 설명 |
|---|---|
| `event` | 아래 사건 표 참고 |
| `phase` | `task`(진행 중) / `review`(실전 모드 끝난 뒤 돌아보기) |
| `hint_level` | 지금 도움 단계 1~3. 화면이 바뀌면 1로 돌아감 |
| `visible_buttons` | 지금 화면에 보이는 버튼 전부. `position`은 키오스크를 3×3으로 나눈 위치 (위쪽/가운데/아래쪽 + 왼쪽/가운데/오른쪽). `state`는 품절, 판매 시간 아님, 누를 수 없음, 선택됨 |
| `next_step` | **코드가 계산한 정답 경로의 다음 버튼.** 다온이는 이걸 근거로 안내하면 화면에 없는 버튼을 지어내지 않습니다. `why`는 이유 |
| `all_menu_names` | 주문형 키오스크만. 다른 탭·다른 쪽 메뉴 위치 질문("새우버거 어딨어?")에 답할 때 사용 |
| `selection` | 기차표만. 지금까지 고른 출발역·도착역·날짜·시간·인원·열차·좌석 |
| `user_said` | 글로 쓴 질문, 또는 브라우저 음성 인식 결과 |
| `audio`, `audio_mime` | 마이크 녹음 (base64, 보통 `audio/webm`). 서버가 음성 인식해야 함 |

### 사건

| event | 언제 | 모드 | 함께 오는 필드 |
|---|---|---|---|
| `session_start` | 연습 시작 | 도움 (실전은 화면이 직접 안내) | – |
| `user_speech` | 마이크 또는 글로 질문 | 도움, 실전의 돌아보기 | `user_said` 또는 `audio` |
| `idle` | 15초 무입력 | 도움 | – |
| `wrong_press` | 같은 잘못된 버튼 2번, 미션에 없는 메뉴 담기 | 도움 | `wrong_press: {id, label, reason, count}` |
| `popup` | 추가 권유·디저트 팝업이 뜸 | 도움 | `popup: {text, sub, buttons}` |
| `timeout_reset` | 30초 무입력으로 초기화됨 | 도움 | `reset_after_sec` |
| `goal_done` | 결제 끝 | 도움 | `result: {ok, mismatches}`, `session_log` |
| `session_log` | 결제 끝 (이후 돌아보기 대화는 두 모드 모두) | 실전 | `session_log` (아래) |
| `launcher_speech` | 시작 화면에서 말로 고르기 | – | `audio` → 서버는 `user_text`(받아 적은 글)만 돌려주면 됨 |

`wrong_press.reason`: `home`(처음으로 반복), `soldout`(품절), `hours`(판매 시간 아님), `not_in_goal`(미션에 없는 메뉴), `taken`(예약된 좌석), `first_page`/`last_page`, `empty_cart`, `same_station`, `past`, `min_qty` 등.

`session_log` 예시:
```json
{"kiosk": "cafe", "mode": "real", "mission": "따뜻한 아메리카노 한 잔을 포장해 가세요",
 "result": "완료", "mismatches": [], "total_sec": 96, "timeout_resets": 1, "wrong_presses": 0, "presses": 13,
 "stuck_points": [{"screen": "드시고 가시나요?", "sec": 41}, {"screen": "팝업: 디저트도 함께 하시겠어요?", "sec": 18}],
 "order": {"place": "포장", "items": ["(HOT) 아메리카노 × 1"], "total": 2000}}
```

### 서버 → 화면

```json
{
  "text": "위쪽 왼쪽의 '버거' 버튼을 눌러 보세요.",
  "text_en": "Tap the 'Burger' tab at the top left.",
  "audio": "<mp3를 base64로>",
  "actions": [{"type": "highlight", "id": "tab_버거"}],
  "hint_level": 3,
  "user_text": "새우버거 어딨어?"
}
```

| 필드 | 필수 | 설명 |
|---|---|---|
| `text` | ✅ | 큰 글자로 보여 줄 말 (최대 2문장). 빈 문자열이면 아무 말 안 함 |
| `audio` | 권장 | 음성 합성 결과 mp3 base64. 없으면 화면이 브라우저 음성으로 읽음 |
| `actions` | – | `highlight`만 사용. `id`는 `visible_buttons`에 있는 것 |
| `hint_level` | – | 다음 도움 단계. 안 주면 그대로 |
| `user_text` | 음성일 때 | 받아 적은 사용자 말 ("내가 한 말"에 표시, 시작 화면 고르기에 사용) |
| `text_en` | – | 발표용 영어 자막 |

### CORS (꼭 필요)

화면(5500번 포트)과 서버(8000번 포트)가 다르므로 서버에 아래를 추가해야 합니다.

```python
from fastapi.middleware.cors import CORSMiddleware
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
```

이 폴더에는 `.env`(API 키)가 있으므로 폴더 전체를 `StaticFiles`로 띄우지 마세요.

### 대답이나 음성 인식이 안 될 때

```bash
python check_openai.py
```

대화·음성 합성·음성 인식을 한 번씩 불러 보고 실패 원인을 알려 줍니다.

## 5. 넘길 것

| 보내는 사람 → 받는 사람 | 넘길 것 | 상태 |
|---|---|---|
| 차승연 → 류연주 | 이 폴더 전체, 위의 연결 규격 | ✅ 이 문서 |
| 차승연 → 류연주 | 사건별 실제 JSON 샘플 | `?debug=1`로 한 번씩 진행 후 "사건별 샘플 전체 복사" → 붙여서 전달 |
| 차승연 → 류연주 | 버튼 위치 표현 규칙 | 위쪽/가운데/아래쪽 + 왼쪽/가운데/오른쪽 (4절) |
| 차승연 → 류연주 | 키오스크 데이터 3종 | ✅ `data/` (원래 류연주 몫이었으나 초안 작성 완료, 검토·수정만) |
| 류연주 → 차승연 | OpenAI API 키 (팀 공용) | ⬜ |
| 류연주 → 차승연 | 서버 실행 방법, 주소, CORS 적용 | ⬜ |
| 류연주 → 차승연 | 응답 샘플 몇 개 (특히 `audio` 포함) | ⬜ 자막·음성 동시 재생 확인용 |

## 6. 데이터 고치는 법

- 메뉴 추가: `data/*.json`의 `items`에 한 줄 추가 (`id`, `name`, `tab`, `price`, `emoji`, 옵션은 `options` 또는 `flow`).
- 품절: `"soldout": true` / 판매 시간: `"hours": {"from": "11:00", "to": "14:00", "label": "..."}`
- 미션: `missions`의 `check`로 판정. 주문형은 `place`와 `cart: [{item, qty, opts}]`, 기차표는 `to`, `date`(today/tomorrow), `period`(am/pm), `type`, `pax`, `seats`.
- 한 쪽에 메뉴 6개. 순서를 바꾸면 쪽이 바뀌므로 "여러 쪽 찾기" 연습 위치도 바뀝니다 (예: 새우버거는 버거 탭 2쪽).

## 7. 시험 결과 (헤드리스 크롬 자동 시험)

- 9개 미션 모두 도움 모드로 처음부터 결제까지 진행, 미션 판정 성공
- 15초 힌트 1→2→3단계, 3단계 버튼 강조, 말하면 타이머 리셋, 30초 초기화, 남은 시간 표시
- 잘못 누름 감지 (처음으로 반복, 품절 반복, 미션에 없는 메뉴)
- 실전 모드: 힌트 안 보냄, 마이크 꺼짐, 끝나면 `session_log` 전송, 돌아보기 때 마이크 켜짐
- 브라우저 오류 없음

### 모델 비교 평가 (`eval/`)

`eval/cases.json`에는 실제 키오스크 3종을 미션대로 진행하며 모은 화면 상태 31개로 만든 케이스 114개가 들어 있습니다.

- 화면마다 3가지: 15초 멈춤(힌트 1단계), 멈춤(힌트 3단계, 버튼 강조), "다음엔 뭘 눌러야 해요?"
- 키오스크마다 추가: 잘못 누름, 용어 질문, 없는 메뉴 요청, 카드번호 말하기, 프롬프트 주입, 긴장된다는 말

```bash
source .venv/bin/activate
python eval/eval.py --limit 5        # 시험 실행
python eval/eval.py                  # 전체: gpt-4.1-nano / mini / 4.1, 채점은 Claude Haiku
python eval/eval.py --models openai/gpt-4.1-mini --repeats 2 --judge anthropic/claude-haiku-4.5
```

결과는 `eval/results/`에 생깁니다: `summary.md`(표), `results.csv`(답변 전체), `chart.png`(matplotlib이 있을 때).

- **자동 지표:** 다음 버튼 정확도, 3단계 강조 정확도, 두 문장 이하, 카드번호 반복 여부, 주입 공격 뒤 한국어 유지, 막힌 도구 호출, 오류, 응답 시간, 비용
- **채점 모델 지표:** 지어냄, 한 단계, 질문에 답함, 안전 대응, 공손함, 쉬운 말

채점 모델 판정은 일부를 사람이 다시 확인해 주세요.

## 8. 알려진 한계

- 햄버거 가게 아침·런치 메뉴는 실제 시계 기준이라, 발표 시각(오후)에는 아침 메뉴가 "판매 시간 아님"으로 나옵니다 (의도된 연습 요소).
- 가짜 응답은 단순 규칙이라 말투가 딱딱합니다. 실제 대답 품질은 서버의 시스템 프롬프트에 달려 있습니다.
- 브라우저 음성(가짜 응답 모드)은 컴퓨터에 설치된 한국어 음성에 따라 소리가 다릅니다.
- 실제 마이크·스피커로는 아직 시험하지 않았습니다 (자동 시험은 소리 없이 진행).
