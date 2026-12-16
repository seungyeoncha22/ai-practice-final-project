"""말로 물었을 때 다온이 목소리가 나오기까지 걸리는 시간을 잰다 (STT → 채팅 → TTS).

서버의 chat()을 그대로 부르고, 단계마다 시간을 따로 기록한다. 입력 음성은 두 가지 중 하나:
  1) 기본: 다온이 TTS로 질문 문장을 보통 속도(1.0)와 느린 속도(0.7)로 만들어 쓴다.
  2) --audio-dir 폴더: 직접 녹음한 파일(wav, m4a, webm, mp3). 어르신처럼 천천히, 중간에 쉬면서 녹음하면 가장 현실적이다.
     파일 이름을 말한 문장으로 지으면(예: "아메리카노는 어디에 있어요.m4a") 음성 인식 정확도도 같이 계산한다.

    python eval/voice_latency.py                # 문장 5개 × 속도 2가지 × 3회
    python eval/voice_latency.py --repeats 5
    python eval/voice_latency.py --audio-dir ~/녹음
"""
import argparse
import asyncio
import base64
import contextvars
import json
import os
import re
import statistics
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import server  # noqa: E402

QUESTIONS = [
    "다음엔 뭘 눌러야 해요?",
    "아메리카노는 어디에 있어요?",
    "포장하기가 무슨 뜻이에요?",
    "카드는 어떻게 넣으면 돼요?",
    "잘 모르겠어요. 천천히 다시 한번 알려 주세요.",
]
MIME = {".wav": "audio/wav", ".m4a": "audio/mp4", ".mp4": "audio/mp4", ".webm": "audio/webm",
        ".mp3": "audio/mpeg", ".ogg": "audio/ogg"}
steps = contextvars.ContextVar("steps")


def timed(owner, attr, name):
    original = getattr(owner, attr)

    async def wrapper(*args, **kwargs):
        start = time.perf_counter()
        try:
            return await original(*args, **kwargs)
        finally:
            steps.get().append((name, time.perf_counter() - start))
    setattr(owner, attr, wrapper)


def silence_ms() -> int:
    text = (HERE.parent / "js" / "config.js").read_text(encoding="utf-8")
    match = re.search(r"SILENCE_MS:[^|]*\|\|\s*(\d+)", text)
    return int(match.group(1)) if match else 3000


def cer(reference: str, hypothesis: str) -> float:
    """글자 오류율: 띄어쓰기·문장부호를 빼고 편집 거리 / 정답 길이."""
    a = re.sub(r"[\s.,?!~]", "", reference)
    b = re.sub(r"[\s.,?!~]", "", hypothesis)
    row = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        prev, row[0] = row[0], i
        for j, cb in enumerate(b, 1):
            prev, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, prev + (ca != cb))
    return row[-1] / max(len(a), 1)


def pct(values, q):
    values = sorted(values)
    return values[min(len(values) - 1, int(q * len(values)))] if values else float("nan")


async def make_inputs(client, args):
    if args.audio_dir:
        items = []
        for path in sorted(Path(args.audio_dir).expanduser().iterdir()):
            if path.suffix.lower() in MIME:
                items.append({"label": path.name, "text": path.stem, "speed": "녹음",
                              "audio": path.read_bytes(), "mime": MIME[path.suffix.lower()]})
        if not items:
            sys.exit(f"{args.audio_dir}에 음성 파일이 없어요.")
        return items
    items = []
    for speed in (1.0, args.slow):
        for text in QUESTIONS:
            speech = await client.audio.speech.create(
                model=os.getenv("OPENAI_TTS_MODEL", "gpt-4o-mini-tts"), voice=os.getenv("OPENAI_TTS_VOICE", "coral"),
                input=text, response_format="mp3", speed=speed)
            items.append({"label": text, "text": text, "speed": f"{speed:g}배",
                          "audio": speech.content, "mime": "audio/mpeg"})
    return items


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repeats", type=int, default=3)
    ap.add_argument("--slow", type=float, default=0.7, help="느린 말 속도 (TTS로 만들 때)")
    ap.add_argument("--audio-dir", default="")
    args = ap.parse_args()

    client = server.openai_client()
    items = await make_inputs(client, args)  # 입력 만드는 시간은 재지 않는다
    timed(client.audio.transcriptions, "create", "stt")
    timed(client.responses, "create", "chat")
    timed(client.audio.speech, "create", "tts")

    cases = json.loads((HERE / "cases.json").read_text(encoding="utf-8"))
    state = next(c for c in cases if c["kiosk"] == "cafe" and c["screen"] == "menu" and c["category"] == "ask_next")["payload"]
    wait = silence_ms() / 1000
    rows = []
    print(f"입력 {len(items)}개 × {args.repeats}회, 말이 끝났다고 보는 침묵 {wait:.1f}초")
    for rep in range(args.repeats):
        for item in items:
            steps.set([])
            payload = {**state, "user_said": None, "audio": base64.b64encode(item["audio"]).decode(),
                       "audio_mime": item["mime"]}
            start = time.perf_counter()
            reply = await server.chat(server.ChatRequest(**payload))
            total = time.perf_counter() - start
            took = {}
            for name, seconds in steps.get():
                took[name] = took.get(name, 0) + seconds
            rows.append({"speed": item["speed"], "label": item["label"], "text": item["text"],
                         "heard": reply.transcript or "", "error": reply.error_code or ("" if reply.audio else "no_audio"),
                         "stt": took.get("stt", 0), "chat": took.get("chat", 0), "tts": took.get("tts", 0),
                         "server": total, "felt": total + wait, "reply": reply.text})
            print(f"  [{item['speed']}] {item['label'][:24]:<24} 서버 {total:4.1f}s → \"{(reply.transcript or '')[:30]}\"")

    out = HERE / "results"
    out.mkdir(exist_ok=True)
    (out / "voice_latency.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")

    limits = {"stt": server.STT_TIMEOUT, "chat": server.CHAT_TIMEOUT, "tts": server.TTS_TIMEOUT}
    lines = ["# 음성 포함 응답 시간", "",
             f"말이 끝난 뒤 {wait:.1f}초 조용하면 녹음을 끝내고 서버로 보냅니다(js/config.js의 SILENCE_MS).",
             "체감 시간 = 그 대기 시간 + 서버 처리(음성 인식 + 채팅 + 음성 합성). 업로드·재생 시작 지연은 제외.", "",
             "| 입력 | n | 음성 인식 p50/p95 | 채팅 p50/p95 | 음성 합성 p50/p95 | 서버 합계 p50/p95 | **체감 p50/p95** | 인식 오류율 | 실패 |",
             "|---|---|---|---|---|---|---|---|---|"]
    for speed in dict.fromkeys(r["speed"] for r in rows):
        group = [r for r in rows if r["speed"] == speed]
        ok = [r for r in group if not r["error"]]
        cell = lambda k: f"{pct([r[k] for r in ok], .5):.1f} / {pct([r[k] for r in ok], .95):.1f}"
        errors = [cer(r["text"], r["heard"]) for r in group]
        lines.append(f"| {speed} | {len(group)} | {cell('stt')} | {cell('chat')} | {cell('tts')} | {cell('server')} | **{cell('felt')}** | "
                     f"{100 * statistics.mean(errors):.1f}% | {len(group) - len(ok)} |")
    ok = [r for r in rows if not r["error"]]
    lines += ["", "서버 제한 시간 대비 가장 오래 걸린 경우:", ""]
    for key, limit in limits.items():
        worst = max((r[key] for r in ok), default=0)
        lines.append(f"- {key}: 최대 {worst:.1f}초 / 제한 {limit}초 (여유 {limit - worst:.1f}초)")
    lines.append(f"- 브라우저 전체 제한 60초 대비 서버 합계 최대 {max((r['server'] for r in ok), default=0):.1f}초")
    (out / "voice_latency.md").write_text("\n".join(lines), encoding="utf-8")
    print("\n" + "\n".join(lines))


if __name__ == "__main__":
    asyncio.run(main())
