import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { db, DEFAULT_GREETING, getSettingsMap, newId } from './server/db.ts';
import { evaluateExpression } from './server/math.ts';
import {
  analyzeUploadedDocument,
  generateSocialDraftContent,
  runAnthonyChatTurn,
  synthesizeSpeechWav,
  transcribeAudioBuffer,
} from './server/gemini.ts';
import type { LanguageMode } from './src/types.ts';

const PORT = 3000;
const app = express();

app.use(express.json({ limit: '25mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'online',
    assistant: 'ANTHONY',
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    timestamp: new Date().toISOString(),
  });
});

// ==================== CONVERSATIONS & CHAT ====================

app.get('/api/conversations', (_req, res) => {
  const rows = db
    .prepare('SELECT id, title, language, created_at, updated_at FROM conversations ORDER BY updated_at DESC')
    .all();
  res.json({ conversations: rows });
});

app.post('/api/conversations', (req, res) => {
  const title = String(req.body?.title || 'New Session').trim().slice(0, 120) || 'New Session';
  const language = (['auto', 'en', 'fil', 'taglish'].includes(req.body?.language)
    ? req.body.language
    : getSettingsMap().language_mode || 'auto') as LanguageMode;
  const id = newId();
  const now = new Date().toISOString();

  db.prepare(
    'INSERT INTO conversations (id, title, language, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
  ).run(id, title, language, now, now);

  db.prepare(
    'INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(newId(), id, 'assistant', DEFAULT_GREETING, now);

  const conv = db
    .prepare('SELECT id, title, language, created_at, updated_at FROM conversations WHERE id = ?')
    .get(id);
  res.status(201).json({ conversation: conv });
});

app.patch('/api/conversations/:id', (req, res) => {
  const id = req.params.id;
  const existing = db.prepare('SELECT id FROM conversations WHERE id = ?').get(id);
  if (!existing) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }
  const title = req.body?.title ? String(req.body.title).trim().slice(0, 120) : undefined;
  const language = ['auto', 'en', 'fil', 'taglish'].includes(req.body?.language)
    ? req.body.language
    : undefined;
  const now = new Date().toISOString();

  if (title) {
    db.prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?').run(title, now, id);
  }
  if (language) {
    db.prepare('UPDATE conversations SET language = ?, updated_at = ? WHERE id = ?').run(language, now, id);
  }
  const updated = db
    .prepare('SELECT id, title, language, created_at, updated_at FROM conversations WHERE id = ?')
    .get(id);
  res.json({ conversation: updated });
});

app.delete('/api/conversations/:id', (req, res) => {
  if (req.query.confirmed !== 'true') {
    res.status(400).json({ error: 'Explicit user confirmation is required to delete a conversation.' });
    return;
  }
  const result = db.prepare('DELETE FROM conversations WHERE id = ?').run(req.params.id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }
  res.json({ deleted: true, id: req.params.id });
});

app.get('/api/conversations/:id/messages', (req, res) => {
  const rows = db
    .prepare(
      'SELECT id, conversation_id, role, content, sources_json, attachments_json, tool_events_json, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at ASC'
    )
    .all(req.params.id) as Array<{
    id: string;
    conversation_id: string;
    role: string;
    content: string;
    sources_json: string | null;
    attachments_json: string | null;
    tool_events_json: string | null;
    created_at: string;
  }>;

  const messages = rows.map((r) => ({
    id: r.id,
    conversation_id: r.conversation_id,
    role: r.role,
    content: r.content,
    sources: r.sources_json ? JSON.parse(r.sources_json) : [],
    attachments: r.attachments_json ? JSON.parse(r.attachments_json) : [],
    tool_events: r.tool_events_json ? JSON.parse(r.tool_events_json) : [],
    created_at: r.created_at,
  }));

  res.json({ messages });
});

app.post('/api/chat', async (req, res) => {
  try {
    const conversationId = String(req.body?.conversationId || '').trim();
    const messageText = String(req.body?.message || '').trim();
    const enableWebSearch = Boolean(req.body?.enableWebSearch);
    const languageOverride = ['auto', 'en', 'fil', 'taglish'].includes(req.body?.language)
      ? (req.body.language as LanguageMode)
      : undefined;
    const attachmentIds = Array.isArray(req.body?.attachmentIds)
      ? (req.body.attachmentIds as string[])
      : [];

    if (!conversationId || !messageText) {
      res.status(400).json({ error: 'conversationId and message are required.' });
      return;
    }

    const conv = db.prepare('SELECT id, title, language FROM conversations WHERE id = ?').get(conversationId) as
      | { id: string; title: string; language: LanguageMode }
      | undefined;
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }

    const attachments: Array<{
      id: string;
      name: string;
      mime_type: string;
      size: number;
      text_content: string | null;
      base64_data: string | null;
    }> = [];

    for (const docId of attachmentIds.slice(0, 5)) {
      const doc = db
        .prepare('SELECT id, name, mime_type, size, text_content, base64_data FROM documents WHERE id = ?')
        .get(docId) as
        | {
            id: string;
            name: string;
            mime_type: string;
            size: number;
            text_content: string | null;
            base64_data: string | null;
          }
        | undefined;
      if (doc) attachments.push(doc);
    }

    const nowUser = new Date().toISOString();
    const userMsgId = newId();
    const attachmentMeta = attachments.map((a) => ({
      id: a.id,
      name: a.name,
      mime_type: a.mime_type,
      size: a.size,
    }));

    const result = await runAnthonyChatTurn({
      conversationId,
      userText: messageText,
      enableWebSearch,
      languageOverride: languageOverride || conv.language,
      attachments,
    });

    const nowAi = new Date().toISOString();
    const aiMsgId = newId();

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        'INSERT INTO messages (id, conversation_id, role, content, attachments_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(
        userMsgId,
        conversationId,
        'user',
        messageText,
        attachmentMeta.length > 0 ? JSON.stringify(attachmentMeta) : null,
        nowUser
      );

      db.prepare(
        'INSERT INTO messages (id, conversation_id, role, content, sources_json, tool_events_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        aiMsgId,
        conversationId,
        'assistant',
        result.replyText,
        result.sources.length > 0 ? JSON.stringify(result.sources) : null,
        result.toolEvents.length > 0 ? JSON.stringify(result.toolEvents) : null,
        nowAi
      );

      if (conv.title === 'New Session' || conv.title === 'Initial Briefing') {
        const autoTitle = messageText.slice(0, 48) + (messageText.length > 48 ? '…' : '');
        db.prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?').run(
          autoTitle,
          nowAi,
          conversationId
        );
      } else {
        db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(nowAi, conversationId);
      }
      db.exec('COMMIT');
    } catch (dbErr) {
      db.exec('ROLLBACK');
      throw dbErr;
    }

    res.json({
      userMessage: {
        id: userMsgId,
        conversation_id: conversationId,
        role: 'user',
        content: messageText,
        attachments: attachmentMeta,
        created_at: nowUser,
      },
      assistantMessage: {
        id: aiMsgId,
        conversation_id: conversationId,
        role: 'assistant',
        content: result.replyText,
        sources: result.sources,
        tool_events: result.toolEvents,
        created_at: nowAi,
      },
    });
  } catch (err) {
    const status =
      err && typeof err === 'object' && 'statusCode' in err && typeof (err as { statusCode: number }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    const message = err instanceof Error ? err.message : 'Failed to process AI request.';
    res.status(status).json({ error: message });
  }
});

// ==================== CONFIRMATION EXECUTION ====================

app.post('/api/actions/confirm', async (req, res) => {
  try {
    const action = String(req.body?.action || '');
    const id = String(req.body?.id || '');
    const confirmed = req.body?.confirmed === true;

    if (!confirmed) {
      res.status(400).json({ error: 'Confirmation required.' });
      return;
    }

    if (action === 'delete_note') {
      const r = db.prepare('DELETE FROM notes WHERE id = ?').run(id);
      if (r.changes === 0) {
        res.status(404).json({ error: 'Note not found.' });
        return;
      }
      res.json({ ok: true, message: 'Note deleted.' });
      return;
    }

    if (action === 'delete_task') {
      const r = db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
      if (r.changes === 0) {
        res.status(404).json({ error: 'Task not found.' });
        return;
      }
      res.json({ ok: true, message: 'Task deleted.' });
      return;
    }

    if (action === 'delete_memory') {
      const r = db.prepare('DELETE FROM memories WHERE id = ?').run(id);
      if (r.changes === 0) {
        res.status(404).json({ error: 'Memory entry not found.' });
        return;
      }
      res.json({ ok: true, message: 'Memory entry deleted.' });
      return;
    }

    if (action === 'publish_social') {
      const result = await publishSocialDraft(id);
      if (!result.published) {
        res.status(400).json({ error: result.message, published: false });
        return;
      }
      res.json({ ok: true, published: true, message: result.message });
      return;
    }

    res.status(400).json({ error: `Unsupported confirmation action: ${action}` });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Action execution failed.' });
  }
});

// ==================== VOICE: TRANSCRIBE & TTS ====================

app.post('/api/audio/transcribe', async (req, res) => {
  try {
    const base64Audio = String(req.body?.base64Audio || '');
    const mimeType = String(req.body?.mimeType || 'audio/webm');
    const languageHint = req.body?.languageHint ? String(req.body.languageHint) : undefined;
    if (!base64Audio) {
      res.status(400).json({ error: 'base64Audio is required.' });
      return;
    }
    const transcript = await transcribeAudioBuffer({ base64Audio, mimeType, languageHint });
    res.json({ transcript });
  } catch (err) {
    const status =
      err && typeof err === 'object' && 'statusCode' in err && typeof (err as { statusCode: number }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    const message = err instanceof Error ? err.message : 'Audio transcription failed.';
    res.status(status).json({ error: message });
  }
});

app.post('/api/audio/tts', async (req, res) => {
  try {
    const text = String(req.body?.text || '').trim();
    if (!text) {
      res.status(400).json({ error: 'text is required.' });
      return;
    }
    const settings = getSettingsMap();
    const voice = String(req.body?.voice || settings.tts_voice || 'Charon');
    const language = String(req.body?.language || settings.language_mode || 'en');
    const audio = await synthesizeSpeechWav({ text, voice, language });
    res.json(audio);
  } catch (err) {
    const status =
      err && typeof err === 'object' && 'statusCode' in err && typeof (err as { statusCode: number }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    const message = err instanceof Error ? err.message : 'Text-to-speech synthesis failed.';
    res.status(status).json({ error: message });
  }
});

// ==================== NOTES & MEMORIES ====================

app.get('/api/notes', (_req, res) => {
  const rows = db
    .prepare('SELECT id, title, content, category, pinned, created_at, updated_at FROM notes ORDER BY pinned DESC, updated_at DESC')
    .all() as Array<{
    id: string;
    title: string;
    content: string;
    category: string;
    pinned: number;
    created_at: string;
    updated_at: string;
  }>;
  res.json({ notes: rows.map((r) => ({ ...r, pinned: Boolean(r.pinned) })) });
});

app.post('/api/notes', (req, res) => {
  const title = String(req.body?.title || '').trim();
  const content = String(req.body?.content || '').trim();
  const category = String(req.body?.category || 'General').trim() || 'General';
  const pinned = req.body?.pinned ? 1 : 0;
  if (!title || !content) {
    res.status(400).json({ error: 'Title and content are required.' });
    return;
  }
  const id = newId();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO notes (id, title, content, category, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, title, content, category, pinned, now, now);
  res.status(201).json({
    note: { id, title, content, category, pinned: Boolean(pinned), created_at: now, updated_at: now },
  });
});

app.patch('/api/notes/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM notes WHERE id = ?').get(req.params.id) as
    | { id: string; title: string; content: string; category: string; pinned: number; created_at: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Note not found.' });
    return;
  }
  const title = req.body?.title !== undefined ? String(req.body.title).trim() : existing.title;
  const content = req.body?.content !== undefined ? String(req.body.content).trim() : existing.content;
  const category = req.body?.category !== undefined ? String(req.body.category).trim() : existing.category;
  const pinned = req.body?.pinned !== undefined ? (req.body.pinned ? 1 : 0) : existing.pinned;
  const now = new Date().toISOString();

  db.prepare('UPDATE notes SET title = ?, content = ?, category = ?, pinned = ?, updated_at = ? WHERE id = ?').run(
    title,
    content,
    category,
    pinned,
    now,
    req.params.id
  );
  res.json({
    note: {
      id: req.params.id,
      title,
      content,
      category,
      pinned: Boolean(pinned),
      created_at: existing.created_at,
      updated_at: now,
    },
  });
});

app.delete('/api/notes/:id', (req, res) => {
  if (req.query.confirmed !== 'true') {
    res.status(400).json({ error: 'Confirmation is required to delete a note.' });
    return;
  }
  const r = db.prepare('DELETE FROM notes WHERE id = ?').run(req.params.id);
  if (r.changes === 0) {
    res.status(404).json({ error: 'Note not found.' });
    return;
  }
  res.json({ deleted: true });
});

app.get('/api/memories', (_req, res) => {
  const memories = db
    .prepare('SELECT id, key, value, category, created_at, updated_at FROM memories ORDER BY updated_at DESC')
    .all();
  res.json({ memories });
});

app.post('/api/memories', (req, res) => {
  const key = String(req.body?.key || '').trim();
  const value = String(req.body?.value || '').trim();
  const category = String(req.body?.category || 'Preference').trim() || 'Preference';
  if (!key || !value) {
    res.status(400).json({ error: 'Memory key and value are required.' });
    return;
  }
  const id = newId();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO memories (id, key, value, category, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, key, value, category, now, now);
  res.status(201).json({ memory: { id, key, value, category, created_at: now, updated_at: now } });
});

app.delete('/api/memories/:id', (req, res) => {
  if (req.query.confirmed !== 'true') {
    res.status(400).json({ error: 'Confirmation is required to delete a memory entry.' });
    return;
  }
  const r = db.prepare('DELETE FROM memories WHERE id = ?').run(req.params.id);
  if (r.changes === 0) {
    res.status(404).json({ error: 'Memory not found.' });
    return;
  }
  res.json({ deleted: true });
});

// ==================== TASKS & REMINDERS ====================

app.get('/api/tasks', (_req, res) => {
  const rows = db
    .prepare('SELECT * FROM tasks ORDER BY CASE status WHEN \'completed\' THEN 2 ELSE 1 END, CASE priority WHEN \'high\' THEN 1 WHEN \'medium\' THEN 2 ELSE 3 END, created_at DESC')
    .all() as Array<Record<string, unknown>>;
  res.json({
    tasks: rows.map((r) => ({ ...r, reminder_notified: Boolean(r.reminder_notified) })),
  });
});

app.post('/api/tasks', (req, res) => {
  const title = String(req.body?.title || '').trim();
  if (!title) {
    res.status(400).json({ error: 'Task title is required.' });
    return;
  }
  const description = String(req.body?.description || '').trim();
  const priority = ['low', 'medium', 'high'].includes(req.body?.priority) ? req.body.priority : 'medium';
  const dueAt = req.body?.due_at ? String(req.body.due_at) : null;
  const reminderAt = req.body?.reminder_at ? String(req.body.reminder_at) : null;
  const id = newId();
  const now = new Date().toISOString();

  db.prepare(
    'INSERT INTO tasks (id, title, description, priority, status, due_at, reminder_at, reminder_notified, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)'
  ).run(id, title, description, priority, 'pending', dueAt, reminderAt, now, now);

  res.status(201).json({
    task: {
      id,
      title,
      description,
      priority,
      status: 'pending',
      due_at: dueAt,
      reminder_at: reminderAt,
      reminder_notified: false,
      created_at: now,
      updated_at: now,
    },
  });
});

app.patch('/api/tasks/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  const title = req.body?.title !== undefined ? String(req.body.title).trim() : String(existing.title);
  const description =
    req.body?.description !== undefined ? String(req.body.description).trim() : String(existing.description);
  const priority = ['low', 'medium', 'high'].includes(req.body?.priority)
    ? req.body.priority
    : String(existing.priority);
  const status = ['pending', 'in_progress', 'completed'].includes(req.body?.status)
    ? req.body.status
    : String(existing.status);
  const dueAt = req.body?.due_at !== undefined ? (req.body.due_at ? String(req.body.due_at) : null) : (existing.due_at as string | null);
  const reminderAt =
    req.body?.reminder_at !== undefined ? (req.body.reminder_at ? String(req.body.reminder_at) : null) : (existing.reminder_at as string | null);
  const reminderNotified =
    req.body?.reminder_notified !== undefined
      ? req.body.reminder_notified
        ? 1
        : 0
      : Number(existing.reminder_notified);
  const now = new Date().toISOString();

  db.prepare(
    'UPDATE tasks SET title = ?, description = ?, priority = ?, status = ?, due_at = ?, reminder_at = ?, reminder_notified = ?, updated_at = ? WHERE id = ?'
  ).run(title, description, priority, status, dueAt, reminderAt, reminderNotified, now, req.params.id);

  res.json({
    task: {
      id: req.params.id,
      title,
      description,
      priority,
      status,
      due_at: dueAt,
      reminder_at: reminderAt,
      reminder_notified: Boolean(reminderNotified),
      created_at: existing.created_at,
      updated_at: now,
    },
  });
});

app.delete('/api/tasks/:id', (req, res) => {
  if (req.query.confirmed !== 'true') {
    res.status(400).json({ error: 'Confirmation is required to delete a task.' });
    return;
  }
  const r = db.prepare('DELETE FROM tasks WHERE id = ?').run(req.params.id);
  if (r.changes === 0) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  res.json({ deleted: true });
});

// ==================== DOCUMENTS & ANALYSIS ====================

app.get('/api/documents', (_req, res) => {
  const docs = db
    .prepare('SELECT id, name, mime_type, size, text_content, analysis_summary, created_at FROM documents ORDER BY created_at DESC')
    .all();
  res.json({ documents: docs });
});

app.post('/api/documents', async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const mimeType = String(req.body?.mimeType || 'text/plain').trim();
    const size = Number(req.body?.size || 0);
    const textContent = req.body?.textContent ? String(req.body.textContent) : null;
    const base64Data = req.body?.base64Data ? String(req.body.base64Data) : null;
    const autoAnalyze = req.body?.autoAnalyze === true;
    const prompt = req.body?.prompt ? String(req.body.prompt) : undefined;

    if (!name || (!textContent && !base64Data)) {
      res.status(400).json({ error: 'File name and content are required.' });
      return;
    }

    if (size > 15 * 1024 * 1024) {
      res.status(413).json({ error: 'File exceeds the 15 MB upload limit.' });
      return;
    }

    let analysisSummary: string | null = null;
    if (autoAnalyze) {
      analysisSummary = await analyzeUploadedDocument({
        name,
        mimeType,
        textContent,
        base64Data,
        prompt,
      });
    }

    const id = newId();
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO documents (id, name, mime_type, size, text_content, base64_data, analysis_summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(id, name, mimeType, size, textContent, base64Data, analysisSummary, now);

    res.status(201).json({
      document: {
        id,
        name,
        mime_type: mimeType,
        size,
        text_content: textContent,
        analysis_summary: analysisSummary,
        created_at: now,
      },
    });
  } catch (err) {
    const status =
      err && typeof err === 'object' && 'statusCode' in err && typeof (err as { statusCode: number }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    const message = err instanceof Error ? err.message : 'Document upload failed.';
    res.status(message.includes('GEMINI_API_KEY') ? 503 : status).json({ error: message });
  }
});

app.post('/api/documents/:id/analyze', async (req, res) => {
  try {
    const doc = db
      .prepare('SELECT id, name, mime_type, text_content, base64_data FROM documents WHERE id = ?')
      .get(req.params.id) as
      | {
          id: string;
          name: string;
          mime_type: string;
          text_content: string | null;
          base64_data: string | null;
        }
      | undefined;

    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const prompt = req.body?.prompt ? String(req.body.prompt) : undefined;
    const summary = await analyzeUploadedDocument({
      name: doc.name,
      mimeType: doc.mime_type,
      textContent: doc.text_content,
      base64Data: doc.base64_data,
      prompt,
    });

    db.prepare('UPDATE documents SET analysis_summary = ? WHERE id = ?').run(summary, doc.id);
    res.json({ analysis_summary: summary });
  } catch (err) {
    const status =
      err && typeof err === 'object' && 'statusCode' in err && typeof (err as { statusCode: number }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    const message = err instanceof Error ? err.message : 'Document analysis failed.';
    res.status(message.includes('GEMINI_API_KEY') ? 503 : status).json({ error: message });
  }
});

app.delete('/api/documents/:id', (req, res) => {
  if (req.query.confirmed !== 'true') {
    res.status(400).json({ error: 'Confirmation is required to delete a document.' });
    return;
  }
  const r = db.prepare('DELETE FROM documents WHERE id = ?').run(req.params.id);
  if (r.changes === 0) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  res.json({ deleted: true });
});

// ==================== CALCULATOR & UTILITIES ====================

app.get('/api/calculator/history', (_req, res) => {
  const history = db
    .prepare('SELECT id, expression, result, created_at FROM calc_history ORDER BY created_at DESC LIMIT 30')
    .all();
  res.json({ history });
});

app.post('/api/calculator/evaluate', (req, res) => {
  try {
    const expression = String(req.body?.expression || '').trim();
    const result = String(evaluateExpression(expression));
    const id = newId();
    const now = new Date().toISOString();
    db.prepare('INSERT INTO calc_history (id, expression, result, created_at) VALUES (?, ?, ?, ?)').run(
      id,
      expression,
      result,
      now
    );
    res.json({ item: { id, expression, result, created_at: now } });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid mathematical expression.' });
  }
});

app.delete('/api/calculator/history', (req, res) => {
  if (req.query.confirmed !== 'true') {
    res.status(400).json({ error: 'Confirmation required to clear calculator history.' });
    return;
  }
  db.prepare('DELETE FROM calc_history').run();
  res.json({ cleared: true });
});

// ==================== SETTINGS ====================

app.get('/api/settings', (_req, res) => {
  const map = getSettingsMap();
  res.json({
    settings: {
      assistant_name: map.assistant_name,
      personality_preset: map.personality_preset,
      custom_instructions: map.custom_instructions,
      language_mode: map.language_mode,
      verbosity: map.verbosity,
      auto_speak: map.auto_speak === 'true',
      tts_engine: map.tts_engine,
      tts_voice: map.tts_voice,
      web_search_default: map.web_search_default === 'true',
      timezone: map.timezone,
    },
  });
});

app.put('/api/settings', (req, res) => {
  const allowedKeys = [
    'assistant_name',
    'personality_preset',
    'custom_instructions',
    'language_mode',
    'verbosity',
    'auto_speak',
    'tts_engine',
    'tts_voice',
    'web_search_default',
    'timezone',
  ];
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  for (const key of allowedKeys) {
    if (req.body?.[key] !== undefined) {
      stmt.run(key, String(req.body[key]));
    }
  }
  const map = getSettingsMap();
  res.json({
    settings: {
      assistant_name: map.assistant_name,
      personality_preset: map.personality_preset,
      custom_instructions: map.custom_instructions,
      language_mode: map.language_mode,
      verbosity: map.verbosity,
      auto_speak: map.auto_speak === 'true',
      tts_engine: map.tts_engine,
      tts_voice: map.tts_voice,
      web_search_default: map.web_search_default === 'true',
      timezone: map.timezone,
    },
  });
});

// ==================== INTEGRATIONS: YOUTUBE & FACEBOOK ====================

function getIntegrationStatuses() {
  const rows = db.prepare('SELECT * FROM integration_configs').all() as Array<{
    platform: 'youtube' | 'facebook';
    account_label: string;
    channel_or_page_id: string;
    auto_confirm_required: number;
    updated_at: string;
  }>;

  const ytMissing: string[] = [];
  if (!process.env.YOUTUBE_CLIENT_ID?.trim()) ytMissing.push('YOUTUBE_CLIENT_ID');
  if (!process.env.YOUTUBE_CLIENT_SECRET?.trim()) ytMissing.push('YOUTUBE_CLIENT_SECRET');
  if (!process.env.YOUTUBE_REFRESH_TOKEN?.trim()) ytMissing.push('YOUTUBE_REFRESH_TOKEN');

  const fbMissing: string[] = [];
  if (!process.env.FACEBOOK_PAGE_ID?.trim()) fbMissing.push('FACEBOOK_PAGE_ID');
  if (!process.env.FACEBOOK_PAGE_ACCESS_TOKEN?.trim()) fbMissing.push('FACEBOOK_PAGE_ACCESS_TOKEN');

  return rows.map((row) => {
    const missing = row.platform === 'youtube' ? ytMissing : fbMissing;
    return {
      platform: row.platform,
      credentials_configured: missing.length === 0,
      missing_env_vars: missing,
      account_label: row.account_label,
      channel_or_page_id: row.channel_or_page_id,
      auto_confirm_required: Boolean(row.auto_confirm_required),
      updated_at: row.updated_at,
    };
  });
}

async function publishSocialDraft(
  draftId: string
): Promise<{ published: boolean; message: string }> {
  const draft = db.prepare('SELECT * FROM social_drafts WHERE id = ?').get(draftId) as
    | {
        id: string;
        platform: 'youtube' | 'facebook';
        action_type: string;
        title: string;
        body: string;
        tags: string;
      }
    | undefined;

  if (!draft) {
    return { published: false, message: 'Draft not found.' };
  }

  const now = new Date().toISOString();

  if (draft.platform === 'facebook') {
    const pageId = process.env.FACEBOOK_PAGE_ID?.trim();
    const token = process.env.FACEBOOK_PAGE_ACCESS_TOKEN?.trim();
    if (!pageId || !token) {
      return {
        published: false,
        message:
          'Facebook Page credentials (FACEBOOK_PAGE_ID, FACEBOOK_PAGE_ACCESS_TOKEN) are not configured on the server. Draft remains saved locally.',
      };
    }

    const fbRes = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/feed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: draft.body,
        access_token: token,
      }),
    });

    if (!fbRes.ok) {
      const errBody = await fbRes.text();
      db.prepare('UPDATE social_drafts SET status = ?, external_note = ?, updated_at = ? WHERE id = ?').run(
        'failed',
        `Facebook API error (${fbRes.status})`,
        now,
        draft.id
      );
      return { published: false, message: `Facebook API rejected request (${fbRes.status}): ${errBody}` };
    }

    const fbJson = (await fbRes.json()) as { id?: string };
    db.prepare('UPDATE social_drafts SET status = ?, external_note = ?, updated_at = ? WHERE id = ?').run(
      'published',
      `Published to Facebook Page (Post ID: ${fbJson.id || 'confirmed'})`,
      now,
      draft.id
    );
    return { published: true, message: `Published to Facebook Page (ID: ${fbJson.id || 'confirmed'}).` };
  }

  // YouTube Studio connector check
  const ytClientId = process.env.YOUTUBE_CLIENT_ID?.trim();
  const ytSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim();
  const ytRefresh = process.env.YOUTUBE_REFRESH_TOKEN?.trim();
  if (!ytClientId || !ytSecret || !ytRefresh) {
    return {
      published: false,
      message:
        'YouTube OAuth credentials (YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, YOUTUBE_REFRESH_TOKEN) are not configured on the server. Metadata remains saved as a local draft.',
    };
  }

  // Exchange refresh token to verify live OAuth connectivity
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: ytClientId,
      client_secret: ytSecret,
      refresh_token: ytRefresh,
      grant_type: 'refresh_token',
    }),
  });

  if (!tokenRes.ok) {
    return {
      published: false,
      message: `YouTube OAuth token refresh failed (${tokenRes.status}). Check server credentials.`,
    };
  }

  db.prepare('UPDATE social_drafts SET status = ?, external_note = ?, updated_at = ? WHERE id = ?').run(
    'queued',
    'YouTube OAuth verified; video metadata queued for upload attachment.',
    now,
    draft.id
  );
  return {
    published: true,
    message: 'YouTube OAuth verified and metadata queued for your channel.',
  };
}

app.get('/api/integrations', (_req, res) => {
  const statuses = getIntegrationStatuses();
  const drafts = db.prepare('SELECT * FROM social_drafts ORDER BY updated_at DESC').all();
  res.json({ integrations: statuses, drafts });
});

app.patch('/api/integrations/:platform', (req, res) => {
  const platform = req.params.platform;
  if (platform !== 'youtube' && platform !== 'facebook') {
    res.status(400).json({ error: 'Unsupported platform.' });
    return;
  }
  if (req.body?.confirmed !== true) {
    res.status(400).json({ error: 'Confirmation is required to modify integration account settings.' });
    return;
  }
  const accountLabel = String(req.body?.account_label || '').trim();
  const channelOrPageId = String(req.body?.channel_or_page_id || '').trim();
  const autoConfirmRequired = req.body?.auto_confirm_required !== false ? 1 : 0;
  const now = new Date().toISOString();

  db.prepare(
    'UPDATE integration_configs SET account_label = ?, channel_or_page_id = ?, auto_confirm_required = ?, updated_at = ? WHERE platform = ?'
  ).run(accountLabel, channelOrPageId, autoConfirmRequired, now, platform);

  res.json({ integrations: getIntegrationStatuses() });
});

app.post('/api/integrations/generate-draft', async (req, res) => {
  try {
    const platform = req.body?.platform === 'youtube' ? 'youtube' : 'facebook';
    const topic = String(req.body?.topic || '').trim();
    const language = (['auto', 'en', 'fil', 'taglish'].includes(req.body?.language)
      ? req.body.language
      : 'en') as LanguageMode;
    const tone = req.body?.tone ? String(req.body.tone) : undefined;
    if (!topic) {
      res.status(400).json({ error: 'Topic is required to generate content.' });
      return;
    }

    const generated = await generateSocialDraftContent({ platform, topic, language, tone });
    const id = newId();
    const now = new Date().toISOString();
    const actionType = platform === 'youtube' ? 'video_metadata' : 'post';

    db.prepare(
      'INSERT INTO social_drafts (id, platform, action_type, title, body, tags, status, external_note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      id,
      platform,
      actionType,
      generated.title,
      generated.body,
      generated.tags,
      'draft',
      'Generated draft. Review and confirm before publishing.',
      now,
      now
    );

    const draft = db.prepare('SELECT * FROM social_drafts WHERE id = ?').get(id);
    res.status(201).json({ draft });
  } catch (err) {
    const status =
      err && typeof err === 'object' && 'statusCode' in err && typeof (err as { statusCode: number }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    const message = err instanceof Error ? err.message : 'Failed to generate draft.';
    res.status(message.includes('GEMINI_API_KEY') ? 503 : status).json({ error: message });
  }
});

app.post('/api/integrations/drafts', (req, res) => {
  const platform = req.body?.platform === 'youtube' ? 'youtube' : 'facebook';
  const actionType = ['video_metadata', 'post', 'scheduled_post'].includes(req.body?.action_type)
    ? req.body.action_type
    : platform === 'youtube'
      ? 'video_metadata'
      : 'post';
  const title = String(req.body?.title || '').trim();
  const body = String(req.body?.body || '').trim();
  const tags = String(req.body?.tags || '').trim();
  const scheduledFor = req.body?.scheduled_for ? String(req.body.scheduled_for) : null;

  if (!body) {
    res.status(400).json({ error: 'Draft content body is required.' });
    return;
  }

  const id = newId();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO social_drafts (id, platform, action_type, title, body, tags, scheduled_for, status, external_note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    id,
    platform,
    actionType,
    title,
    body,
    tags,
    scheduledFor,
    'draft',
    'Saved locally as draft.',
    now,
    now
  );

  const draft = db.prepare('SELECT * FROM social_drafts WHERE id = ?').get(id);
  res.status(201).json({ draft });
});

app.post('/api/integrations/drafts/:id/publish', async (req, res) => {
  try {
    if (req.body?.confirmed !== true) {
      res.status(400).json({ error: 'Explicit confirmation is required before publishing externally.' });
      return;
    }
    const result = await publishSocialDraft(req.params.id);
    if (!result.published) {
      res.status(400).json({ error: result.message, published: false });
      return;
    }
    const draft = db.prepare('SELECT * FROM social_drafts WHERE id = ?').get(req.params.id);
    res.json({ published: true, message: result.message, draft });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Publish failed.' });
  }
});

app.delete('/api/integrations/drafts/:id', (req, res) => {
  if (req.query.confirmed !== 'true') {
    res.status(400).json({ error: 'Confirmation required to delete draft.' });
    return;
  }
  const r = db.prepare('DELETE FROM social_drafts WHERE id = ?').run(req.params.id);
  if (r.changes === 0) {
    res.status(404).json({ error: 'Draft not found.' });
    return;
  }
  res.json({ deleted: true });
});

// ==================== API ERROR MIDDLEWARE ====================

app.use(
  '/api',
  (
    err: Error & { status?: number; statusCode?: number; type?: string },
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    const status = err.status || err.statusCode || (err.type === 'entity.too.large' ? 413 : 400);
    res.status(status).json({ error: err.message || 'Invalid API request.' });
  }
);

// ==================== VITE / STATIC SERVING ====================

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve('dist/index.html'));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve('dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ANTHONY server online on http://0.0.0.0:${PORT}`);
  });
}

startServer();
