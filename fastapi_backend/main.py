import ast
import operator
import os
import uuid
from typing import Any, Dict

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from google import genai
from google.genai import types

from database import DEFAULT_GREETING, get_connection, init_db, now_iso
from schemas import (
    CalcRequest,
    ChatRequest,
    ConversationCreate,
    MemoryCreate,
    NoteCreate,
    SocialDraftCreate,
    TaskCreate,
)

load_dotenv()
init_db()

app = FastAPI(title="ANTHONY Personal AI Assistant API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.getenv("APP_URL", "http://localhost:3000")],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

SAFE_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
    ast.USub: operator.neg,
    ast.UAdd: operator.pos,
}


def safe_eval_ast(node: ast.AST) -> float:
    if isinstance(node, ast.Expression):
        return safe_eval_ast(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return float(node.value)
    if isinstance(node, ast.BinOp) and type(node.op) in SAFE_OPS:
        return SAFE_OPS[type(node.op)](safe_eval_ast(node.left), safe_eval_ast(node.right))
    if isinstance(node, ast.UnaryOp) and type(node.op) in SAFE_OPS:
        return SAFE_OPS[type(node.op)](safe_eval_ast(node.operand))
    raise ValueError("Unsupported expression syntax")


def get_ai_client() -> genai.Client:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail="GEMINI_API_KEY is not configured on the server.",
        )
    return genai.Client(api_key=api_key)


@app.get("/api/health")
def health() -> Dict[str, Any]:
    return {
        "status": "online",
        "assistant": "ANTHONY",
        "geminiConfigured": bool(os.getenv("GEMINI_API_KEY", "").strip()),
        "timestamp": now_iso(),
    }


@app.get("/api/conversations")
def list_conversations() -> Dict[str, Any]:
    conn = get_connection()
    rows = conn.execute("SELECT * FROM conversations ORDER BY updated_at DESC").fetchall()
    conn.close()
    return {"conversations": [dict(r) for r in rows]}


@app.post("/api/conversations", status_code=201)
def create_conversation(payload: ConversationCreate) -> Dict[str, Any]:
    cid = str(uuid.uuid4())
    ts = now_iso()
    conn = get_connection()
    conn.execute(
        "INSERT INTO conversations (id, title, language, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        (cid, payload.title, payload.language, ts, ts),
    )
    conn.execute(
        "INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)",
        (str(uuid.uuid4()), cid, "assistant", DEFAULT_GREETING, ts),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM conversations WHERE id = ?", (cid,)).fetchone()
    conn.close()
    return {"conversation": dict(row)}


@app.delete("/api/conversations/{conv_id}")
def delete_conversation(conv_id: str, confirmed: bool = Query(False)) -> Dict[str, Any]:
    if not confirmed:
        raise HTTPException(status_code=400, detail="Explicit confirmation required.")
    conn = get_connection()
    cur = conn.execute("DELETE FROM conversations WHERE id = ?", (conv_id,))
    conn.commit()
    conn.close()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    return {"deleted": True, "id": conv_id}


@app.post("/api/chat")
def chat_turn(payload: ChatRequest) -> Dict[str, Any]:
    client = get_ai_client()
    conn = get_connection()
    conv = conn.execute("SELECT * FROM conversations WHERE id = ?", (payload.conversationId,)).fetchone()
    if not conv:
        conn.close()
        raise HTTPException(status_code=404, detail="Conversation not found.")

    ts_user = now_iso()
    user_msg_id = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)",
        (user_msg_id, payload.conversationId, "user", payload.message, ts_user),
    )

    config_kwargs: Dict[str, Any] = {
        "system_instruction": "You are Anthony, a calm, intelligent, JARVIS-inspired personal AI assistant supporting English, Filipino, and Taglish.",
    }
    if payload.enableWebSearch:
        config_kwargs["tools"] = [types.Tool(google_search=types.GoogleSearch())]

    response = client.models.generate_content(
        model="gemini-4-hydrogen",
        contents=payload.message,
        config=types.GenerateContentConfig(**config_kwargs),
    )
    reply_text = response.text or "Understood."
    ts_ai = now_iso()
    ai_msg_id = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)",
        (ai_msg_id, payload.conversationId, "assistant", reply_text, ts_ai),
    )
    conn.execute("UPDATE conversations SET updated_at = ? WHERE id = ?", (ts_ai, payload.conversationId))
    conn.commit()
    conn.close()

    return {
        "userMessage": {
            "id": user_msg_id,
            "conversation_id": payload.conversationId,
            "role": "user",
            "content": payload.message,
            "created_at": ts_user,
        },
        "assistantMessage": {
            "id": ai_msg_id,
            "conversation_id": payload.conversationId,
            "role": "assistant",
            "content": reply_text,
            "created_at": ts_ai,
        },
    }


@app.get("/api/notes")
def list_notes() -> Dict[str, Any]:
    conn = get_connection()
    rows = conn.execute("SELECT * FROM notes ORDER BY pinned DESC, updated_at DESC").fetchall()
    conn.close()
    return {"notes": [{**dict(r), "pinned": bool(r["pinned"])} for r in rows]}


@app.post("/api/notes", status_code=201)
def create_note(payload: NoteCreate) -> Dict[str, Any]:
    nid = str(uuid.uuid4())
    ts = now_iso()
    conn = get_connection()
    conn.execute(
        "INSERT INTO notes (id, title, content, category, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (nid, payload.title, payload.content, payload.category, int(payload.pinned), ts, ts),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM notes WHERE id = ?", (nid,)).fetchone()
    conn.close()
    return {"note": {**dict(row), "pinned": bool(row["pinned"])}}


@app.get("/api/memories")
def list_memories() -> Dict[str, Any]:
    conn = get_connection()
    rows = conn.execute("SELECT * FROM memories ORDER BY updated_at DESC").fetchall()
    conn.close()
    return {"memories": [dict(r) for r in rows]}


@app.post("/api/memories", status_code=201)
def create_memory(payload: MemoryCreate) -> Dict[str, Any]:
    mid = str(uuid.uuid4())
    ts = now_iso()
    conn = get_connection()
    conn.execute(
        "INSERT INTO memories (id, key, value, category, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        (mid, payload.key, payload.value, payload.category, ts, ts),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM memories WHERE id = ?", (mid,)).fetchone()
    conn.close()
    return {"memory": dict(row)}


@app.get("/api/tasks")
def list_tasks() -> Dict[str, Any]:
    conn = get_connection()
    rows = conn.execute("SELECT * FROM tasks ORDER BY created_at DESC").fetchall()
    conn.close()
    return {"tasks": [{**dict(r), "reminder_notified": bool(r["reminder_notified"])} for r in rows]}


@app.post("/api/tasks", status_code=201)
def create_task(payload: TaskCreate) -> Dict[str, Any]:
    tid = str(uuid.uuid4())
    ts = now_iso()
    conn = get_connection()
    conn.execute(
        "INSERT INTO tasks (id, title, description, priority, status, due_at, reminder_at, reminder_notified, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', ?, ?, 0, ?, ?)",
        (tid, payload.title, payload.description, payload.priority, payload.due_at, payload.reminder_at, ts, ts),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM tasks WHERE id = ?", (tid,)).fetchone()
    conn.close()
    return {"task": {**dict(row), "reminder_notified": bool(row["reminder_notified"])}}


@app.post("/api/calculator/evaluate")
def evaluate_calc(payload: CalcRequest) -> Dict[str, Any]:
    try:
        tree = ast.parse(payload.expression.strip(), mode="eval")
        value = safe_eval_ast(tree)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid expression: {exc}") from exc

    cid = str(uuid.uuid4())
    ts = now_iso()
    res_str = str(round(value, 12)).rstrip("0").rstrip(".") if "." in str(value) else str(value)
    conn = get_connection()
    conn.execute(
        "INSERT INTO calc_history (id, expression, result, created_at) VALUES (?, ?, ?, ?)",
        (cid, payload.expression, res_str, ts),
    )
    conn.commit()
    conn.close()
    return {"item": {"id": cid, "expression": payload.expression, "result": res_str, "created_at": ts}}


@app.post("/api/integrations/drafts", status_code=201)
def save_social_draft(payload: SocialDraftCreate) -> Dict[str, Any]:
    did = str(uuid.uuid4())
    ts = now_iso()
    conn = get_connection()
    conn.execute(
        "INSERT INTO social_drafts (id, platform, action_type, title, body, tags, scheduled_for, status, external_note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', 'Saved locally as draft.', ?, ?)",
        (did, payload.platform, payload.action_type, payload.title, payload.body, payload.tags, payload.scheduled_for, ts, ts),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM social_drafts WHERE id = ?", (did,)).fetchone()
    conn.close()
    return {"draft": dict(row)}


@app.get("/api/integrations")
def list_integrations() -> Dict[str, Any]:
    conn = get_connection()
    configs = conn.execute("SELECT * FROM integration_configs").fetchall()
    drafts = conn.execute("SELECT * FROM social_drafts ORDER BY updated_at DESC").fetchall()
    conn.close()

    yt_missing = [
        k for k in ("YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET", "YOUTUBE_REFRESH_TOKEN")
        if not os.getenv(k, "").strip()
    ]
    fb_missing = [
        k for k in ("FACEBOOK_PAGE_ID", "FACEBOOK_PAGE_ACCESS_TOKEN")
        if not os.getenv(k, "").strip()
    ]

    statuses = []
    for row in configs:
        missing = yt_missing if row["platform"] == "youtube" else fb_missing
        statuses.append({
            "platform": row["platform"],
            "credentials_configured": len(missing) == 0,
            "missing_env_vars": missing,
            "account_label": row["account_label"],
            "channel_or_page_id": row["channel_or_page_id"],
            "auto_confirm_required": bool(row["auto_confirm_required"]),
            "updated_at": row["updated_at"],
        })

    return {"integrations": statuses, "drafts": [dict(d) for d in drafts]}
