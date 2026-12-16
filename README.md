# ANTHONY — Personal AI Assistant

ANTHONY is a futuristic, JARVIS-inspired personal AI assistant featuring a dark black and navy HUD, cyan/electric-blue holographic core orb, multilingual intelligence (English, Filipino, Taglish), voice input and text-to-speech, SQLite persistence, and creator integration readiness for YouTube Studio and Facebook Pages.

## Features

- **AI Chat Assistant & Holographic Orb**: Powered server-side via Gemini Interactions API with stateful SQLite conversation history, function calling, and an animated canvas orb reacting to `idle`, `listening`, `thinking`, `speaking`, and `error`.
- **Voice Input & Text-to-Speech**: Microphone dictation (Web Speech API with MediaRecorder + server-side audio transcription fallback) and neural cloud TTS / browser speech synthesis playback.
- **English, Filipino, and Taglish Support**: Per-session and global language controls.
- **Persistent Notes & Long-Term Memory**: Create, pin, search, and store facts Anthony recalls across sessions.
- **Task Manager & Reminders**: Priority tasks, due timestamps, reminder alerts, and browser notifications.
- **Calculator & Date/Time**: Safe recursive-descent scientific expression evaluator with SQLite history, world clocks, and countdown timer.
- **Document Upload & Analysis**: Upload text, CSV, JSON, PDF, or images for AI analysis and chat attachment.
- **Web Search Grounding**: Live Google Search grounding with clickable source citations.
- **Confirmation-Gated Creator Integrations**: YouTube Studio & Facebook Page AI draft studio and publishing queue requiring explicit confirmation and server-side credential checks.

## Environment Variables

Configure secrets in `.env` (never commit `.env` or expose keys to the browser):

```bash
GEMINI_API_KEY="your-gemini-api-key"
APP_URL="http://localhost:3000"

# Optional: defaults automatically to ./data/anthony.db if omitted
SQLITE_DB_PATH="./data/anthony.db"

# Optional external publishing credentials (Anthony works fully without these)
YOUTUBE_CLIENT_ID=""
YOUTUBE_CLIENT_SECRET=""
YOUTUBE_REFRESH_TOKEN=""
FACEBOOK_PAGE_ID=""
FACEBOOK_PAGE_ACCESS_TOKEN=""
```

## SQLite Persistence

Anthony automatically creates `./data/anthony.db` on first startup if `SQLITE_DB_PATH` is not provided. No manual database setup is required.

## Connecting YouTube & Facebook Later (Optional)

Anthony runs completely without social media credentials configured—you can still use the AI Content Studio and manage local drafts. When you are ready to enable live publishing:

### 1. YouTube Studio (YouTube Data API v3)
1. Open [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Enable **YouTube Data API v3** under **APIs & Services > Library**.
3. Configure the OAuth consent screen and create an **OAuth 2.0 Client ID** (Web application or Desktop).
4. Obtain an OAuth refresh token with the `https://www.googleapis.com/auth/youtube` or `https://www.googleapis.com/auth/youtube.upload` scope.
5. Set `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, and `YOUTUBE_REFRESH_TOKEN` in your server environment (`.env` or AI Studio **Settings > Secrets**) and restart the server.

### 2. Facebook Page Manager (Meta Graph API)
1. Open [Meta for Developers](https://developers.facebook.com/) and create a Business app.
2. Add the **Pages API** use case and request `pages_manage_posts` and `pages_read_engagement` permissions.
3. Generate a long-lived **Page Access Token** for your target Facebook Page and copy your numeric **Page ID**.
4. Set `FACEBOOK_PAGE_ID` and `FACEBOOK_PAGE_ACCESS_TOKEN` in your server environment (`.env` or AI Studio **Settings > Secrets**) and restart the server.

Never place these credentials in client-side code or `VITE_*` variables; the server reads them exclusively from `process.env`.

## Running the Integrated Full-Stack App (Node + Vite + SQLite)

```bash
npm install
npm run dev
```

For production builds:

```bash
npm run build
npm run start
```

## Running the Python FastAPI Backend

A complete Python FastAPI backend sharing the same SQLite schema (`data/anthony.db`) is included in `fastapi_backend/`:

```bash
cd fastapi_backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```
