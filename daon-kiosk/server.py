"""FastAPI backend for Daon, the kiosk practice companion."""

import asyncio
import base64
import binascii
import json
import logging
import os
import re
from functools import lru_cache
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from openai import APIConnectionError, APIStatusError, AsyncOpenAI, OpenAIError
from pydantic import BaseModel, Field, computed_field

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent

load_dotenv(ROOT / ".env")

PROMPT = (ROOT / "prompt.md").read_text(encoding="utf-8")
EVENTS_WITH_GUIDANCE = {"idle", "wrong_press", "user_speech", "popup"}
MAX_AUDIO_BYTES = 4 * 1024 * 1024
MAX_BASE64_CHARS = 4 * ((MAX_AUDIO_BYTES + 2) // 3)
AUDIO_EXTENSIONS = {
    "audio/webm": "webm", "video/webm": "webm", "audio/ogg": "ogg",
    "audio/wav": "wav", "audio/x-wav": "wav", "audio/mpeg": "mp3",
    "audio/mp4": "m4a", "video/mp4": "mp4", "audio/x-m4a": "m4a",
}
SENSITIVE_NUMBER = re.compile(
    r"(?<!\d)\d{6}[- ]?[1-8]\d{6}(?!\d)"
    r"|(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)"
    r"|(?:비밀번호|비밀 번호|카드\s*번호|주민등록\s*번호|PIN)"
    r"\s*(?:는|은|가|이)?\s*[:：]?\s*(?:[\d공영일이삼사오육칠팔구][ -]?){4,}",
    re.IGNORECASE,
)
PRIVACY = ("카드나 주민등록번호, 비밀번호는 말씀하지 마세요. 여기서는 연습용 카드만 써요.",
           "Please keep card numbers, ID numbers, and PINs private. Use only the practice card here.")
LOCAL_REPLIES = {
    "start": ("연습을 시작해 볼까요? 막히면 편하게 물어보세요.",
              "Shall we start practicing? Ask me if you get stuck."),
    "no_speech": ("잘 들리지 않았어요. 한 번 더 말씀해 주세요.",
                  "I couldn't hear that. Please say it again."),
    "speech_error": ("지금은 음성을 듣기 어려워요. 잠시 뒤 다시 말씀해 주세요.",
                     "I can't hear audio right now. Please try speaking again shortly."),
    "chat_error": ("지금은 답변을 준비하기 어려워요. 잠시 뒤 다시 시도해 주세요.",
                   "I can't prepare a reply right now. Please try again shortly."),
    "timeout": ("시간이 지나 처음 화면으로 돌아갔어요. 괜찮아요, 다시 시작해 볼까요?",
                "The kiosk returned to the start when time ran out. Shall we try again?"),
}

Kiosk = Literal["cafe", "fastfood", "train"]
HintLevel = Literal[1, 2, 3]
Event = Literal["idle", "wrong_press", "user_speech", "popup", "timeout_reset",
                "goal_done", "session_log", "select_kiosk", "session_start", "launcher_speech",
                "launcher_chat", "narrate"]
log = logging.getLogger(__name__)


class Button(BaseModel):
    id: str = Field(min_length=1, max_length=100)
    label: str = Field(min_length=1, max_length=160)
    position: str | None = Field(default=None, max_length=100)
    disabled: bool = False
    state: str | None = Field(default=None, max_length=40)
    detail: str | None = Field(default=None, max_length=300)


class StuckPoint(BaseModel):
    screen: str = Field(max_length=100)
    sec: int = Field(ge=0)


class SessionLog(BaseModel):
    kiosk: Kiosk | None = None
    mode: str | None = None

    mission: str = Field(max_length=500)
    result: str = Field(max_length=80)

    mismatches: list[str] = Field(default_factory=list)

    total_sec: int = Field(ge=0)
    timeout_resets: int = Field(ge=0)

    wrong_presses: int = Field(default=0, ge=0)
    presses: int = Field(default=0, ge=0)

    stuck_points: list[StuckPoint] = Field(
        default_factory=list,
        max_length=30
    )

    order: dict | None = None


class MissionResult(BaseModel):
    ok: bool
    mismatches: list[str] = Field(default_factory=list, max_length=40)


class Turn(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(max_length=1500)


class ChatRequest(BaseModel):
    narration: str | None = Field(default=None, max_length=300)
    session_id: str | None = None
    event: Event
    phase: Literal["task", "review"] = "task"
    mode: Literal["hint", "help", "real"] = "hint"

    kiosk: Kiosk | None = None
    kiosk_name: str | None = None

    screen: str = Field(default="", max_length=100)
    screen_title: str | None = None

    visible_buttons: list[Button] = Field(
        default_factory=list,
        max_length=80
    )

    all_menu_names: list[str] = Field(
        default_factory=list,
        max_length=150
    )

    cart: list[str | dict] = Field(
        default_factory=list,
        max_length=40
    )

    cart_total: int | None = None
    place: str | None = None
    current_tab: str | None = None
    pending_item: dict | str | None = None

    goal: str = Field(default="", max_length=500)
    hint_level: HintLevel = 1

    seconds_idle: int | None = Field(default=None, ge=0)
    reset_after_sec: int | None = Field(default=None, ge=0)

    wrong_press: dict | None = None
    next_step: dict | None = None
    popup: dict | None = None
    selection: dict | None = None

    user_said: str | None = Field(
        default=None,
        max_length=1500
    )

    audio: str | None = Field(
        default=None,
        max_length=MAX_BASE64_CHARS + 200
    )

    audio_mime: str | None = Field(
        default=None,
        max_length=120
    )

    english_caption: bool = False
    stuck_again: bool = False
    history: list[Turn] = Field(default_factory=list, max_length=12)

    session_log: SessionLog | None = None
    result: MissionResult | None = None


class ChatReply(BaseModel):
    text: str = ""
    audio: str | None = None
    actions: list[dict] = Field(default_factory=list)
    hint_level: HintLevel
    transcript: str | None = None
    text_en: str | None = None
    # 실패했을 때만 채워짐. 예: "stt:insufficient_quota", "chat:invalid_api_key"
    error_code: str | None = None

    @computed_field
    @property
    def user_text(self) -> str | None:
        return self.transcript


app = FastAPI(title="Daon Kiosk Coach")
configured_origins = os.getenv(
    "DAON_FRONTEND_ORIGINS", "http://localhost:5500,http://127.0.0.1:5500"
)
origins = [origin.strip() for origin in configured_origins.split(",") if origin.strip()]
if origins:
    app.add_middleware(CORSMiddleware, allow_origins=origins,
                       allow_methods=["GET", "POST"], allow_headers=["Content-Type"])


@app.exception_handler(RequestValidationError)
async def invalid_request(_request: Request, error: RequestValidationError):
    fields = [{"field": ".".join(map(str, issue["loc"])), "type": issue["type"]}
              for issue in error.errors()]
    return JSONResponse(status_code=422, content={"detail": fields})


@app.get("/api/health")
async def health():
    return {"status": "ok"}


@app.get("/api/kiosks/{kiosk}")
async def kiosk_data(kiosk: Kiosk):
    path = ROOT / "data" / f"{kiosk}.json"
    return json.loads(path.read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def openai_client():
    key = os.getenv("OPENAI_API_KEY")
    if not key:
        raise HTTPException(status_code=503, detail="OPENAI_API_KEY를 설정해 주세요.")
    return AsyncOpenAI(api_key=key, timeout=15, max_retries=1)


# 단계별 최대 대기 시간(초). 합계가 js/config.js 의 TIMEOUT_MS 보다 짧아야 한다.
STT_TIMEOUT, CHAT_TIMEOUT, TTS_TIMEOUT = 12, 20, 12


def error_name(error: Exception) -> str:
    """사용자에게 보여도 되는 짧은 실패 원인. API 키가 섞일 수 있는 원문은 쓰지 않는다."""
    if isinstance(error, HTTPException):
        return "no_api_key"
    if isinstance(error, APIStatusError):
        return str(error.code or f"http_{error.status_code}")
    if isinstance(error, (APIConnectionError, asyncio.TimeoutError)):
        return "timeout_or_network"
    return type(error).__name__


def decode_recording(audio: str, mime: str | None) -> tuple[str, bytes, str]:
    if audio.startswith("data:"):
        header, separator, audio = audio.partition(",")
        if not separator or not header.lower().endswith(";base64"):
            raise HTTPException(status_code=422, detail="음성은 Base64로 보내 주세요.")
        mime = header[5:]
    mime = (mime or "audio/webm").split(";", 1)[0].strip().lower()
    extension = AUDIO_EXTENSIONS.get(mime)
    if not extension:
        raise HTTPException(status_code=422, detail="지원하지 않는 음성 형식입니다.")
    if len(audio) > MAX_BASE64_CHARS:
        raise HTTPException(status_code=413, detail="음성은 4MB까지 보낼 수 있어요.")
    try:
        recording = base64.b64decode(audio, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=422, detail="음성의 Base64 형식이 올바르지 않아요.") from None
    if not recording or len(recording) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=422, detail="4MB 이하의 녹음 파일을 보내 주세요.")
    return (f"recording.{extension}", recording, mime)


def function_tool(name: str, description: str, properties: dict) -> dict:
    return {
        "type": "function", "name": name, "description": description, "strict": True,
        "parameters": {"type": "object", "properties": properties,
                       "required": list(properties), "additionalProperties": False},
    }


def actions_for(request: ChatRequest, said: str) -> dict:
    level = request.hint_level
    tools = {}
    visible_ids = list(dict.fromkeys(
        button.id for button in request.visible_buttons
        if not button.disabled and button.state not in {"품절", "판매 시간 아님", "누를 수 없음"}
    ))
    if request.mode != "real" and request.event in EVENTS_WITH_GUIDANCE:
        if level == 3 and visible_ids:
            tools["highlight_button"] = function_tool(
                "highlight_button", "Highlight one visible enabled button without pressing it.",
                {"id": {"type": "string", "enum": visible_ids}},
            )
        if request.event == "user_speech" and request.stuck_again and level < 3:
            tools["set_hint_level"] = function_tool(
                "set_hint_level", "Raise the next turn's hint level by one.",
                {"n": {"type": "integer", "enum": [level + 1]}},
            )
    if request.event == "launcher_chat" and visible_ids:
        tools["choose_launcher_card"] = function_tool(
            "choose_launcher_card",
            "Choose one start-screen card, only after the learner clearly decided on it. "
            "Never call it when they are asking about a card or are unsure.",
            {"id": {"type": "string", "enum": visible_ids}},
        )
    return tools


def validate_call(name: str, arguments: str, tools: dict) -> dict | None:
    if name not in tools:
        return None
    try:
        args = json.loads(arguments)
    except (ValueError, TypeError):
        return None
    properties = tools[name]["parameters"]["properties"]
    if not isinstance(args, dict) or args.keys() != properties.keys():
        return None
    for key, schema in properties.items():
        value = args[key]
        if schema["type"] == "string" and not isinstance(value, str):
            return None
        if schema["type"] == "integer" and type(value) is not int:
            return None
        if "enum" in schema and value not in schema["enum"]:
            return None
    if name == "highlight_button":
        return {"type": "highlight", "id": args["id"]}
    if name == "choose_launcher_card":
        return {"type": "launcher_choose", "id": args["id"]}
    if name == "set_hint_level":
        return {"type": name, "n": args["n"]}
    return {"type": name}


# Keep the turn self-contained so concurrent browser sessions share no conversation state.
async def coach(client: AsyncOpenAI, request: ChatRequest, said: str) -> ChatReply:
    tools = actions_for(request, said)
    context = request.model_dump(exclude={"audio", "audio_mime", "user_said", "history"}, exclude_none=True)
    context["mode"] = "real" if request.mode == "real" else "hint"
    context["user_said"] = said
    if request.event == "session_log":
        points = context["session_log"]["stuck_points"]
        context["session_log"]["stuck_points"] = sorted(points, key=lambda p: p["sec"], reverse=True)
        # 주문이 끝난 뒤이므로 지금 화면을 안내할 만한 정보는 모델에 주지 않는다.
        for key in ("screen", "screen_title", "current_tab", "pending_item", "cart", "cart_total",
                    "visible_buttons", "next_step", "popup", "selection", "hint_level",
                    "stuck_again", "seconds_idle", "goal"):
            context.pop(key, None)
        context["kiosk_state"] = "finished"
        context["review_buttons"] = [
            "같은 연습 다시", "다온이와 함께 하기" if request.mode == "real" else "혼자 해 보기",
            "다른 연습 고르기",
        ]
    # 이전 대화는 화면이 보내 준다. 서버에는 아무것도 저장하지 않는다.
    conversation = [{"role": turn.role, "content": turn.text} for turn in request.history
                    if turn.text.strip() and not SENSITIVE_NUMBER.search(turn.text)]
    conversation.append({"role": "user", "content": json.dumps(context, ensure_ascii=False)})
    reply = ChatReply(hint_level=request.hint_level, transcript=said or None)
    output_format = {
        "type": "json_schema", "name": "daon_reply", "strict": True,
        "schema": {
            "type": "object", "properties": {
                "text": {"type": "string"}, "text_en": {"type": ["string", "null"]},
            },
            "required": ["text", "text_en"], "additionalProperties": False,
        },
    }

    for turn in range(3):
        available_tools = list(tools.values()) if turn < 2 else []
        # 힌트 3단계에서는 말만 하고 강조를 빠뜨리는 일이 잦았다(평가 58~61%). 첫 턴에 강조를 반드시 부르게 한다.
        # 고를 수 있는 버튼은 여전히 지금 보이는 버튼(enum)뿐이고, 서버가 다시 검증한다.
        force = turn == 0 and "highlight_button" in tools
        response = await client.responses.create(
            model=os.getenv("OPENAI_CHAT_MODEL", "gpt-4.1-mini"),
            instructions=PROMPT, input=conversation, store=False,
            text={"format": output_format}, tools=available_tools,
            tool_choice={"type": "function", "name": "highlight_button"} if force else "auto",
            parallel_tool_calls=False, max_output_tokens=400,
        )
        calls = [item for item in response.output if item.type == "function_call"]
        if not calls:
            result = json.loads(response.output_text)
            reply.text = result["text"].strip()
            reply.text_en = result["text_en"] if request.english_caption else None
            if not reply.text:
                raise ValueError("Empty model reply")
            break

        conversation.extend(response.output)
        for call in calls:
            action = validate_call(call.name, call.arguments, tools if available_tools else {})
            accepted = action is not None and all(
                existing["type"] != action["type"] for existing in reply.actions
            )
            if accepted:
                reply.actions.append(action)
                if action["type"] == "launcher_choose":
                    return reply
                if action["type"] == "set_hint_level":
                    reply.hint_level = action["n"]
            conversation.append({"type": "function_call_output", "call_id": call.call_id,
                                 "output": json.dumps({"accepted": accepted})})
    else:
        raise ValueError("Model did not finish the turn")

    if request.event in {"idle", "wrong_press"}:
        reply.hint_level = min(request.hint_level + 1, 3)
    return reply


def local_reply(request: ChatRequest, lines: tuple[str, str], **fields) -> ChatReply:
    korean, english = lines
    return ChatReply(hint_level=request.hint_level, text=korean,
                     text_en=english if request.english_caption else None, **fields)


def select_kiosk(request: ChatRequest, said: str) -> ChatReply:
    choices = (
        ("cafe", ("카페", "커피"), "다온 커피", "Daon Coffee"),
        ("fastfood", ("패스트푸드", "햄버거", "버거"), "다온 버거", "Daon Burger"),
        ("train", ("기차", "열차", "철도", "ktx"), "다온 철도", "Daon Rail"),
    )
    words = re.sub(r"\s+", "", said.lower())
    matches = [choice for choice in choices if any(alias in words for alias in choice[1])]
    if len(matches) != 1:
        return local_reply(
            request, ("카페, 햄버거, 기차표 중 무엇을 연습할까요?",
                      "Would you like to practice at a cafe, a burger kiosk, or a train kiosk?"),
            transcript=said or None,
        )
    kiosk, _, korean, english = matches[0]
    return local_reply(request, (f"{korean}를 선택했어요.", f"Selected {english}."),
                       transcript=said, actions=[{"type": "select_kiosk", "kiosk": kiosk}])


def chat_failed(request: ChatRequest, said: str, error: Exception) -> ChatReply:
    """모델이 답하지 못해도 키오스크 엔진이 계산한 다음 버튼은 안내한다."""
    lines = LOCAL_REPLIES["chat_error"]
    step = request.next_step or {}
    button = next((b for b in request.visible_buttons
                   if b.id == step.get("id") and not b.disabled
                   and b.state not in {"품절", "판매 시간 아님", "누를 수 없음"}), None)
    if button and request.mode != "real":
        where = f"{button.position}의 " if button.position else ""
        lines = (f"지금은 자세히 답하기 어려워요. 우선 {where}'{button.label}' 버튼을 눌러 보세요.",
                 f"I can't answer fully right now. For now, try the '{button.label}' button.")
    return local_reply(request, lines, transcript=said or None,
                       error_code=f"chat:{error_name(error)}")


async def with_audio(client: AsyncOpenAI | None, reply: ChatReply) -> ChatReply:
    # 이미 OpenAI 호출이 실패했으면 기다리지 않고 브라우저 음성으로 읽는다.
    if reply.text and client and not reply.error_code:
        try:
            speech = await asyncio.wait_for(client.audio.speech.create(
                model=os.getenv("OPENAI_TTS_MODEL", "gpt-4o-mini-tts"),
                voice=os.getenv("OPENAI_TTS_VOICE", "coral"),
                input=reply.text, response_format="mp3", speed=float(os.getenv("OPENAI_TTS_SPEED", "0.85")),
                instructions="Speak polite Korean slowly and warmly. Pause between sentences.",
            ), TTS_TIMEOUT)
            reply.audio = base64.b64encode(speech.content).decode("ascii")
        except (OpenAIError, asyncio.TimeoutError) as error:
            log.warning("Daon TTS failed: %s", error_name(error))
    return reply


narrations: dict[str, ChatReply] = {}


async def narrate(text: str) -> ChatReply:
    """화면이 정한 안내 문장을 다온이 목소리로 바꾼다. 같은 문장은 다시 만들지 않는다."""
    if text in narrations:
        return narrations[text]
    try:
        reply = await with_audio(openai_client(), ChatReply(text=text, hint_level=1))
    except HTTPException:
        return ChatReply(text=text, hint_level=1)
    if reply.audio and len(narrations) < 100:
        narrations[text] = reply
    return reply


@app.post("/chat", response_model=ChatReply)
@app.post("/api/chat", response_model=ChatReply)
async def chat(request: ChatRequest):
    silent = ChatReply(hint_level=request.hint_level)
    if request.event == "narrate":
        return await narrate(request.narration or "")
    if request.phase == "review" and request.event == "user_speech":
        request = request.model_copy(update={"event": "session_log"})
    elif request.mode == "real" and request.event != "session_log":
        return silent
    if request.event == "idle" and request.seconds_idle is not None and request.seconds_idle < 10:
        return silent
    if request.event not in {"select_kiosk", "launcher_speech", "launcher_chat"} and request.kiosk is None:
        raise HTTPException(status_code=422, detail="kiosk를 지정해 주세요.")
    if request.event == "session_log":
        if request.session_log is None:
            raise HTTPException(status_code=422, detail="돌아보기 기록이 필요해요.")
        if request.session_log.kiosk not in (None, request.kiosk):
            raise HTTPException(status_code=422, detail="기록의 kiosk 값이 일치하지 않아요.")

    said = (request.user_said or "").strip()
    recording = None
    if not said and request.audio and request.event in {
        "user_speech", "session_log", "select_kiosk", "launcher_speech"
    }:
        recording = decode_recording(request.audio, request.audio_mime)
    if request.event == "launcher_speech" and not recording:
        if SENSITIVE_NUMBER.search(said):
            return local_reply(request, PRIVACY)
        if not said:
            return local_reply(request, LOCAL_REPLIES["no_speech"])
        return ChatReply(hint_level=request.hint_level, transcript=said)

    try:
        client = openai_client()
    except HTTPException as error:
        log.error("OPENAI_API_KEY가 없습니다. daon-kiosk/.env 를 확인하세요.")
        if recording:
            return local_reply(request, LOCAL_REPLIES["speech_error"],
                               error_code=f"stt:{error_name(error)}")
        if request.event in {"select_kiosk", "session_start", "timeout_reset"}:
            client = None
        else:
            return chat_failed(request, said, error)

    if recording:
        try:
            transcription = await asyncio.wait_for(client.audio.transcriptions.create(
                model=os.getenv("OPENAI_STT_MODEL", "gpt-4o-mini-transcribe"),
                file=recording, language="ko",
            ), STT_TIMEOUT)
            said = transcription.text.strip()
        except (OpenAIError, asyncio.TimeoutError) as error:
            log.warning("Daon STT failed: %s", error_name(error))
            return local_reply(request, LOCAL_REPLIES["speech_error"],
                               error_code=f"stt:{error_name(error)}")
        if not said:
            return await with_audio(client, local_reply(request, LOCAL_REPLIES["no_speech"]))

    if SENSITIVE_NUMBER.search(said):
        reply = local_reply(request, PRIVACY)
    elif request.event == "launcher_speech":
        return ChatReply(hint_level=request.hint_level, transcript=said)
    elif request.event == "select_kiosk":
        reply = select_kiosk(request, said)
    elif request.event == "session_start":
        reply = local_reply(request, LOCAL_REPLIES["start"])
    elif request.event == "user_speech" and not said:
        reply = local_reply(request, LOCAL_REPLIES["no_speech"])
    elif request.event == "timeout_reset":
        reply = local_reply(request, LOCAL_REPLIES["timeout"])
        reply.hint_level = 1
    else:
        try:
            reply = await asyncio.wait_for(coach(client, request, said), CHAT_TIMEOUT)
        except (OpenAIError, asyncio.TimeoutError, ValueError, TypeError, KeyError) as error:
            log.warning("Daon chat failed: %s", error_name(error))
            reply = chat_failed(request, said, error)

    return await with_audio(client, reply)
