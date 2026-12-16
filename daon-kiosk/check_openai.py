"""OpenAI 연결 점검: python check_openai.py (대화·음성 합성·음성 인식을 한 번씩 호출)"""

import os
from pathlib import Path

from dotenv import load_dotenv
from openai import APIConnectionError, APIStatusError, OpenAI, OpenAIError

load_dotenv(Path(__file__).resolve().parent / ".env")

HELP = {
    "invalid_api_key": "API 키가 잘못됐습니다. .env의 OPENAI_API_KEY를 새 키로 바꾸세요.",
    "insufficient_quota": "크레딧이 없습니다. OpenAI 결제(Billing) 페이지에서 잔액을 확인하세요.",
    "credits_exhausted": "크레딧이 없습니다. OpenAI 결제(Billing) 페이지에서 잔액을 확인하세요.",
    "rate_limit_exceeded": "요청이 너무 많습니다. 1분 뒤 다시 해 보세요.",
    "model_not_found": "이 키로 쓸 수 없는 모델입니다. 프로젝트의 모델 권한을 확인하세요.",
}


def check(name, call):
    try:
        result = call()
    except OpenAIError as error:
        if isinstance(error, APIStatusError):
            code = error.code or f"http_{error.status_code}"
            print(f"[실패] {name}: {code} (HTTP {error.status_code})")
        else:
            code = type(error).__name__
            print(f"[실패] {name}: {code}")
        hint = HELP.get(code)
        if not hint and isinstance(error, APIConnectionError):
            hint = "인터넷 연결(학교 와이파이 차단 포함)을 확인하세요."
        if hint:
            print("       →", hint)
        return None
    print(f"[정상] {name}")
    return result


key = os.getenv("OPENAI_API_KEY")
if not key:
    raise SystemExit("[실패] OPENAI_API_KEY가 없습니다. daon-kiosk/.env 파일에 넣어 주세요.")
if key != key.strip() or not key.isascii():
    raise SystemExit("[실패] OPENAI_API_KEY에 공백이나 한글이 섞여 있습니다.")

client = OpenAI(api_key=key, timeout=30, max_retries=0)
chat = os.getenv("OPENAI_CHAT_MODEL", "gpt-4.1-mini")
tts = os.getenv("OPENAI_TTS_MODEL", "gpt-4o-mini-tts")
stt = os.getenv("OPENAI_STT_MODEL", "gpt-4o-mini-transcribe")

check(f"대화 ({chat})", lambda: client.responses.create(
    model=chat, input="안녕이라고만 답해 줘.", max_output_tokens=50, store=False))
speech = check(f"음성 합성 ({tts})", lambda: client.audio.speech.create(
    model=tts, voice=os.getenv("OPENAI_TTS_VOICE", "coral"), input="새우버거 어디 있어요?",
    response_format="mp3"))
if speech is None:
    print("[생략] 음성 인식: 시험할 음성을 만들지 못했습니다.")
else:
    heard = check(f"음성 인식 ({stt})", lambda: client.audio.transcriptions.create(
        model=stt, file=("test.mp3", speech.content, "audio/mpeg"), language="ko"))
    if heard is not None:
        print("       들은 말:", heard.text)
