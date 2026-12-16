import { GoogleGenAI } from '@google/genai';
import { db, getSettingsMap, newId } from './db.ts';
import { evaluateExpression } from './math.ts';
import type {
  GroundedSource,
  LanguageMode,
  PendingConfirmation,
  ToolEvent,
} from '../src/types.ts';

let sharedAi: GoogleGenAI | null = null;
let sharedAudioAi: GoogleGenAI | null = null;
let hydrogenCooldownUntil = 0;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: 30000 },
    });
  }
  return sharedAi;
}

function getAudioAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!sharedAudioAi) {
    sharedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: 30000 },
    });
  }
  return sharedAudioAi;
}

function buildSystemInstruction(languageOverride?: LanguageMode): string {
  const settings = getSettingsMap();
  const assistantName = settings.assistant_name || 'Anthony';
  const preset = settings.personality_preset || 'jarvis';
  const languageMode = languageOverride || (settings.language_mode as LanguageMode) || 'auto';
  const verbosity = settings.verbosity || 'balanced';
  const timezone = settings.timezone || 'Asia/Manila';

  const now = new Date();
  let formattedTime = now.toISOString();
  try {
    formattedTime = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      dateStyle: 'full',
      timeStyle: 'long',
    }).format(now);
  } catch {
    formattedTime = now.toUTCString();
  }

  const presetMap: Record<string, string> = {
    jarvis:
      'You are calm, composed, intelligent, subtly witty in an understated British-inspired butler-engineer manner, proactive, and deeply dependable—inspired by JARVIS.',
    executive:
      'You are crisp, executive-ready, analytical, and direct. Prioritize high-signal insights, structured takeaways, and actionable next steps.',
    taglish_companion:
      'You are warm, attentive, modern, and conversational—combining sharp intelligence with natural Taglish warmth.',
    architect:
      'You are methodical, systems-oriented, and technically rigorous—breaking down complex problems cleanly and accurately.',
  };

  const languageRules: Record<string, string> = {
    auto: 'Detect the user’s language automatically (English, Filipino/Tagalog, or Taglish) and respond naturally in the matching language.',
    en: 'Respond in clear, articulate English unless the user explicitly asks for a translation.',
    fil: 'Respond naturally in fluent Filipino (Tagalog), using respectful and clear phrasing.',
    taglish:
      'Respond naturally in polished, intelligent Taglish (blending English technical terms seamlessly with conversational Filipino).',
  };

  const verbosityRules: Record<string, string> = {
    concise: 'Keep replies brief and focused unless asked for depth.',
    balanced: 'Provide thorough yet well-paced, easy-to-scan answers.',
    detailed: 'Provide comprehensive, structured explanations with supporting details.',
  };

  const memories = db
    .prepare('SELECT key, value, category FROM memories ORDER BY updated_at DESC LIMIT 25')
    .all() as Array<{ key: string; value: string; category: string }>;

  const pendingTasks = db
    .prepare(
      "SELECT id, title, priority, due_at, status FROM tasks WHERE status != 'completed' ORDER BY CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, created_at DESC LIMIT 15"
    )
    .all() as Array<{ id: string; title: string; priority: string; due_at: string | null; status: string }>;

  const pinnedNotes = db
    .prepare('SELECT title, content, category FROM notes ORDER BY pinned DESC, updated_at DESC LIMIT 10')
    .all() as Array<{ title: string; content: string; category: string }>;

  const memoryBlock =
    memories.length > 0
      ? memories.map((m) => `- [${m.category}] ${m.key}: ${m.value}`).join('\n')
      : 'None stored yet.';

  const taskBlock =
    pendingTasks.length > 0
      ? pendingTasks
          .map((t) => `- (${t.priority}) ${t.title}${t.due_at ? ` [Due: ${t.due_at}]` : ''} [id:${t.id}]`)
          .join('\n')
      : 'No active tasks.';

  const notesBlock =
    pinnedNotes.length > 0
      ? pinnedNotes.map((n) => `- ${n.title} (${n.category}): ${n.content.slice(0, 180)}`).join('\n')
      : 'No notes saved yet.';

  return [
    `You are ${assistantName}, a futuristic personal AI assistant.`,
    presetMap[preset] || presetMap.jarvis,
    languageRules[languageMode] || languageRules.auto,
    verbosityRules[verbosity] || verbosityRules.balanced,
    `Current real-world date and time (${timezone}): ${formattedTime}.`,
    'CRITICAL INTEGRITY RULES:',
    '- Never claim an action succeeded unless a tool call returned confirmation that it succeeded.',
    '- Never fabricate web search facts, dates, or external social media post results.',
    '- Before deleting any note, task, or memory, or publishing to YouTube/Facebook, call request_action_confirmation so the user can confirm in the interface.',
    '- When using save_memory, create_note, create_task, complete_task, or calculate_math, report the exact outcome returned by the tool.',
    settings.custom_instructions ? `User custom instructions: ${settings.custom_instructions}` : '',
    `Persistent Long-Term Memory:\n${memoryBlock}`,
    `Active Tasks:\n${taskBlock}`,
    `Recent Notes:\n${notesBlock}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

const ASSISTANT_FUNCTION_TOOLS = [
  {
    type: 'function' as const,
    name: 'save_memory',
    description: 'Save or update a persistent fact, user preference, or context item into long-term SQLite memory.',
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Short label for the memory, e.g. "Preferred language" or "Project deadline"' },
        value: { type: 'string', description: 'Detailed value to remember' },
        category: { type: 'string', description: 'Category such as Preference, Personal, Work, or Project' },
      },
      required: ['key', 'value'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_note',
    description: 'Save a new persistent note in the user’s Notes & Memory workspace.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Concise title for the note' },
        content: { type: 'string', description: 'Full body content of the note' },
        category: { type: 'string', description: 'Category such as General, Work, Ideas, or Meeting' },
      },
      required: ['title', 'content'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_task',
    description: 'Create a new task or reminder in the user’s Task Manager.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Task title' },
        description: { type: 'string', description: 'Optional details' },
        priority: { type: 'string', enum: ['low', 'medium', 'high'], description: 'Task priority' },
        due_at: { type: 'string', description: 'Optional ISO 8601 due date/time string' },
        reminder_at: { type: 'string', description: 'Optional ISO 8601 reminder date/time string' },
      },
      required: ['title'],
    },
  },
  {
    type: 'function' as const,
    name: 'complete_task',
    description: 'Mark an existing task as completed by ID or matching title.',
    parameters: {
      type: 'object',
      properties: {
        task_id_or_title: { type: 'string', description: 'Task ID or partial title to match' },
      },
      required: ['task_id_or_title'],
    },
  },
  {
    type: 'function' as const,
    name: 'calculate_math',
    description: 'Safely evaluate a mathematical or scientific expression and store it in calculator history.',
    parameters: {
      type: 'object',
      properties: {
        expression: { type: 'string', description: 'Mathematical expression such as "(1250 * 1.12) / 12" or "sqrt(144) + pow(2, 8)"' },
      },
      required: ['expression'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_current_datetime',
    description: 'Get the current exact date, time, and timezone.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function' as const,
    name: 'draft_social_post',
    description: 'Create a draft for YouTube metadata or a Facebook Page post in the Integrations queue (does NOT publish externally).',
    parameters: {
      type: 'object',
      properties: {
        platform: { type: 'string', enum: ['youtube', 'facebook'] },
        action_type: { type: 'string', enum: ['video_metadata', 'post', 'scheduled_post'] },
        title: { type: 'string', description: 'Video title or post headline' },
        body: { type: 'string', description: 'Video description or post caption' },
        tags: { type: 'string', description: 'Comma-separated tags or hashtags' },
      },
      required: ['platform', 'body'],
    },
  },
  {
    type: 'function' as const,
    name: 'request_action_confirmation',
    description: 'Ask the user for explicit confirmation before deleting a note/task/memory or publishing an external post.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['delete_note', 'delete_task', 'delete_memory', 'publish_social'],
        },
        target_id_or_title: { type: 'string', description: 'ID or title of the target record' },
        reason: { type: 'string', description: 'Human-readable summary of what will happen if confirmed' },
      },
      required: ['action', 'target_id_or_title', 'reason'],
    },
  },
];

function executeToolCall(
  name: string,
  args: Record<string, unknown>
): { output: Record<string, unknown>; event: ToolEvent } {
  const now = new Date().toISOString();

  if (name === 'save_memory') {
    const key = String(args.key || '').trim();
    const value = String(args.value || '').trim();
    const category = String(args.category || 'Preference').trim() || 'Preference';
    if (!key || !value) {
      return {
        output: { ok: false, error: 'Missing key or value' },
        event: { name, summary: 'Failed to save memory (missing data)', status: 'failed' },
      };
    }
    const existing = db.prepare('SELECT id FROM memories WHERE lower(key) = lower(?)').get(key) as
      | { id: string }
      | undefined;
    if (existing) {
      db.prepare('UPDATE memories SET value = ?, category = ?, updated_at = ? WHERE id = ?').run(
        value,
        category,
        now,
        existing.id
      );
    } else {
      db.prepare(
        'INSERT INTO memories (id, key, value, category, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(newId(), key, value, category, now, now);
    }
    return {
      output: { ok: true, key, value, category },
      event: { name, summary: `Saved memory: ${key}`, status: 'executed' },
    };
  }

  if (name === 'create_note') {
    const title = String(args.title || '').trim();
    const content = String(args.content || '').trim();
    const category = String(args.category || 'General').trim() || 'General';
    if (!title || !content) {
      return {
        output: { ok: false, error: 'Title and content are required' },
        event: { name, summary: 'Failed to create note', status: 'failed' },
      };
    }
    const id = newId();
    db.prepare(
      'INSERT INTO notes (id, title, content, category, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)'
    ).run(id, title, content, category, now, now);
    return {
      output: { ok: true, id, title, category },
      event: { name, summary: `Created note "${title}"`, status: 'executed' },
    };
  }

  if (name === 'create_task') {
    const title = String(args.title || '').trim();
    const description = String(args.description || '').trim();
    const priority = ['low', 'medium', 'high'].includes(String(args.priority))
      ? String(args.priority)
      : 'medium';
    const dueAt = args.due_at ? String(args.due_at) : null;
    const reminderAt = args.reminder_at ? String(args.reminder_at) : null;
    if (!title) {
      return {
        output: { ok: false, error: 'Task title is required' },
        event: { name, summary: 'Failed to create task', status: 'failed' },
      };
    }
    const id = newId();
    db.prepare(
      'INSERT INTO tasks (id, title, description, priority, status, due_at, reminder_at, reminder_notified, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)'
    ).run(id, title, description, priority, 'pending', dueAt, reminderAt, now, now);
    return {
      output: { ok: true, id, title, priority, due_at: dueAt, reminder_at: reminderAt },
      event: { name, summary: `Added task "${title}" (${priority})`, status: 'executed' },
    };
  }

  if (name === 'complete_task') {
    const query = String(args.task_id_or_title || '').trim();
    const row = db
      .prepare(
        "SELECT id, title FROM tasks WHERE id = ? OR lower(title) LIKE lower(?) ORDER BY updated_at DESC LIMIT 1"
      )
      .get(query, `%${query}%`) as { id: string; title: string } | undefined;
    if (!row) {
      return {
        output: { ok: false, error: `No task matching "${query}" found.` },
        event: { name, summary: `Task "${query}" not found`, status: 'failed' },
      };
    }
    db.prepare("UPDATE tasks SET status = 'completed', updated_at = ? WHERE id = ?").run(now, row.id);
    return {
      output: { ok: true, id: row.id, title: row.title, status: 'completed' },
      event: { name, summary: `Completed task "${row.title}"`, status: 'executed' },
    };
  }

  if (name === 'calculate_math') {
    const expr = String(args.expression || '').trim();
    try {
      const result = String(evaluateExpression(expr));
      db.prepare('INSERT INTO calc_history (id, expression, result, created_at) VALUES (?, ?, ?, ?)').run(
        newId(),
        expr,
        result,
        now
      );
      return {
        output: { ok: true, expression: expr, result },
        event: { name, summary: `${expr} = ${result}`, status: 'executed' },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Calculation failed';
      return {
        output: { ok: false, error: msg },
        event: { name, summary: `Calculation error: ${msg}`, status: 'failed' },
      };
    }
  }

  if (name === 'get_current_datetime') {
    const settings = getSettingsMap();
    const tz = settings.timezone || 'Asia/Manila';
    const d = new Date();
    let localFormatted = d.toISOString();
    try {
      localFormatted = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        dateStyle: 'full',
        timeStyle: 'long',
      }).format(d);
    } catch {
      localFormatted = d.toUTCString();
    }
    return {
      output: { ok: true, iso_utc: d.toISOString(), timezone: tz, formatted: localFormatted },
      event: { name, summary: `Checked time (${tz})`, status: 'executed' },
    };
  }

  if (name === 'draft_social_post') {
    const platform = args.platform === 'youtube' ? 'youtube' : 'facebook';
    const actionType =
      args.action_type === 'video_metadata' || args.action_type === 'scheduled_post'
        ? args.action_type
        : 'post';
    const title = String(args.title || '').trim();
    const body = String(args.body || '').trim();
    const tags = String(args.tags || '').trim();
    const id = newId();
    db.prepare(
      'INSERT INTO social_drafts (id, platform, action_type, title, body, tags, status, external_note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      id,
      platform,
      actionType,
      title,
      body,
      tags,
      'draft',
      'Saved locally as draft. Review and confirm before publishing.',
      now,
      now
    );
    return {
      output: {
        ok: true,
        id,
        platform,
        status: 'draft',
        note: 'Saved as local draft only. Ask the user to review in Integrations before publishing.',
      },
      event: { name, summary: `Saved ${platform} draft "${title || body.slice(0, 32)}"`, status: 'executed' },
    };
  }

  if (name === 'request_action_confirmation') {
    const action = String(args.action || 'delete_note') as PendingConfirmation['action'];
    const target = String(args.target_id_or_title || '').trim();
    const reason = String(args.reason || 'Please confirm this action.').trim();
    let resolvedId = target;
    let resolvedLabel = target;

    if (action === 'delete_note') {
      const note = db
        .prepare('SELECT id, title FROM notes WHERE id = ? OR lower(title) LIKE lower(?) LIMIT 1')
        .get(target, `%${target}%`) as { id: string; title: string } | undefined;
      if (note) {
        resolvedId = note.id;
        resolvedLabel = note.title;
      }
    } else if (action === 'delete_task') {
      const task = db
        .prepare('SELECT id, title FROM tasks WHERE id = ? OR lower(title) LIKE lower(?) LIMIT 1')
        .get(target, `%${target}%`) as { id: string; title: string } | undefined;
      if (task) {
        resolvedId = task.id;
        resolvedLabel = task.title;
      }
    } else if (action === 'delete_memory') {
      const mem = db
        .prepare('SELECT id, key FROM memories WHERE id = ? OR lower(key) LIKE lower(?) LIMIT 1')
        .get(target, `%${target}%`) as { id: string; key: string } | undefined;
      if (mem) {
        resolvedId = mem.id;
        resolvedLabel = mem.key;
      }
    } else if (action === 'publish_social') {
      const draft = db
        .prepare('SELECT id, title, platform FROM social_drafts WHERE id = ? OR lower(title) LIKE lower(?) LIMIT 1')
        .get(target, `%${target}%`) as { id: string; title: string; platform: string } | undefined;
      if (draft) {
        resolvedId = draft.id;
        resolvedLabel = `${draft.platform}: ${draft.title || draft.id}`;
      }
    }

    const pending: PendingConfirmation = {
      id: newId(),
      action,
      title: `Confirm ${action.replace('_', ' ')}`,
      description: `${reason} (Target: ${resolvedLabel})`,
      payload: { id: resolvedId, label: resolvedLabel },
    };

    return {
      output: {
        ok: true,
        awaiting_user_confirmation: true,
        confirmation_id: pending.id,
        target: resolvedLabel,
      },
      event: {
        name,
        summary: `Awaiting confirmation: ${resolvedLabel}`,
        status: 'requires_confirmation',
        pendingAction: pending,
      },
    };
  }

  return {
    output: { ok: false, error: `Unknown tool: ${name}` },
    event: { name, summary: `Unknown tool ${name}`, status: 'failed' },
  };
}

function extractSourcesFromInteraction(interaction: {
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      annotations?: Array<{ type?: string; url?: string; title?: string }>;
    }>;
  }>;
}): GroundedSource[] {
  const byUrl = new Map<string, GroundedSource>();
  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url && !byUrl.has(ann.url)) {
              byUrl.set(ann.url, { url: ann.url, title: ann.title });
            }
          }
        }
      }
    }
  }
  return Array.from(byUrl.values());
}

export interface ChatTurnAttachment {
  id: string;
  name: string;
  mime_type: string;
  size: number;
  text_content?: string | null;
  base64_data?: string | null;
}

export class GeminiApiError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'GeminiApiError';
    this.statusCode = statusCode;
  }
}

function getErrorStatus(err: unknown): number {
  if (err && typeof err === 'object') {
    const rec = err as { status?: number; statusCode?: number; code?: number; name?: string; message?: string };
    if (typeof rec.status === 'number') return rec.status;
    if (typeof rec.statusCode === 'number') return rec.statusCode;
    const msg = String(rec.message || '');
    const name = String(rec.name || '');
    if (
      name === 'TimeoutError' ||
      name === 'APIConnectionTimeoutError' ||
      msg.toLowerCase().includes('timed out') ||
      msg.toLowerCase().includes('aborted due to timeout')
    ) {
      return 504;
    }
    const m = msg.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
    if (m) return Number(m[1]);
  }
  return 500;
}

function formatGeminiError(err: unknown, usedWebSearch = false): GeminiApiError {
  if (err instanceof GeminiApiError) return err;
  const rawMsg = err instanceof Error ? err.message : String(err || 'AI service error');
  const status = getErrorStatus(err);

  if (rawMsg.includes('GEMINI_API_KEY')) {
    return new GeminiApiError(
      'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.',
      503
    );
  }
  if (status === 403 || rawMsg.includes('PERMISSION_DENIED') || rawMsg.includes('API_KEY_INVALID')) {
    return new GeminiApiError(
      'Gemini API authentication failed. Please verify GEMINI_API_KEY in Settings > Secrets.',
      403
    );
  }
  if (status === 429 || rawMsg.includes('RESOURCE_EXHAUSTED') || rawMsg.includes('quota')) {
    return new GeminiApiError(
      usedWebSearch
        ? 'Web Search Grounding quota is exceeded on the current API key tier. Disable the "Web Search" toggle to chat normally, or select a billing-enabled API key in Settings > Secrets.'
        : 'Gemini API rate limit or quota exceeded. Please wait a moment and try again, or check your API plan in Settings > Secrets.',
      429
    );
  }
  if (status === 503 || status === 504) {
    return new GeminiApiError(
      'Gemini AI service is temporarily experiencing high demand or timed out. Please retry in a few seconds.',
      status
    );
  }
  return new GeminiApiError(rawMsg || 'Failed to communicate with Gemini AI.', status >= 400 ? status : 500);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type InteractionResult = Exclude<
  Awaited<ReturnType<GoogleGenAI['interactions']['create']>>,
  AsyncIterable<unknown>
>;

async function createInteractionWithRetry(
  client: GoogleGenAI,
  params: Record<string, unknown>,
  options?: { allowModelFallback?: boolean; usedWebSearch?: boolean }
): Promise<InteractionResult> {
  const allowFallback = options?.allowModelFallback !== false;
  const primaryModel = String(params.model || 'gemini-4-hydrogen');
  const now = Date.now();

  let modelsToTry: string[];
  if (allowFallback && primaryModel === 'gemini-4-hydrogen') {
    modelsToTry =
      now < hydrogenCooldownUntil
        ? ['gemini-3.5-flash-lite']
        : ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
  } else {
    modelsToTry = [primaryModel];
  }

  let lastErr: unknown = null;

  for (let i = 0; i < modelsToTry.length; i++) {
    const model = modelsToTry[i];
    const hasNextFallback = i < modelsToTry.length - 1;
    const maxAttempts = hasNextFallback ? 1 : 2;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const res = await client.interactions.create(
          {
            ...params,
            model,
            stream: false,
          } as Parameters<GoogleGenAI['interactions']['create']>[0],
          {
            maxRetries: 0,
            timeout: model === 'gemini-4-hydrogen' && hasNextFallback ? 12000 : 30000,
          }
        );
        return res as InteractionResult;
      } catch (err) {
        lastErr = err;
        const status = getErrorStatus(err);
        const isTransient = status === 503 || status === 502 || status === 504 || status === 500;
        const isModelRateLimit = status === 429 && hasNextFallback;

        if ((isTransient || isModelRateLimit) && hasNextFallback) {
          if (model === 'gemini-4-hydrogen') {
            hydrogenCooldownUntil = Date.now() + (status === 429 ? 15 * 60_000 : 3 * 60_000);
          }
          break;
        }

        if (isTransient && attempt === 0 && !hasNextFallback) {
          await sleep(500);
          continue;
        }

        throw formatGeminiError(err, options?.usedWebSearch);
      }
    }
  }

  throw formatGeminiError(lastErr, options?.usedWebSearch);
}

export async function runAnthonyChatTurn(params: {
  conversationId: string;
  userText: string;
  enableWebSearch: boolean;
  languageOverride?: LanguageMode;
  attachments?: ChatTurnAttachment[];
}): Promise<{
  replyText: string;
  sources: GroundedSource[];
  toolEvents: ToolEvent[];
  modelUsed: string;
}> {
  const client = getAiClient();
  const systemInstruction = buildSystemInstruction(params.languageOverride);

  // Build stateless replay from recent SQLite messages so history is always durable
  const recentMessages = db
    .prepare(
      "SELECT role, content FROM messages WHERE conversation_id = ? AND role IN ('user', 'assistant') AND length(trim(content)) > 0 ORDER BY created_at DESC LIMIT 16"
    )
    .all(params.conversationId) as Array<{ role: string; content: string }>;
  recentMessages.reverse();

  type ContentBlock =
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
    | { type: 'document'; mime_type: string; data: string };

  const currentUserBlocks: ContentBlock[] = [];
  for (const att of params.attachments ?? []) {
    if (att.mime_type.startsWith('image/') && att.base64_data) {
      currentUserBlocks.push({
        type: 'image',
        mime_type: att.mime_type,
        data: att.base64_data,
      });
    } else if (att.mime_type === 'application/pdf' && att.base64_data) {
      currentUserBlocks.push({
        type: 'document',
        mime_type: att.mime_type,
        data: att.base64_data,
      });
    } else if (att.text_content) {
      currentUserBlocks.push({
        type: 'text',
        text: `[Attached File: ${att.name} (${att.mime_type})]\n\`\`\`\n${att.text_content.slice(0, 40000)}\n\`\`\``,
      });
    }
  }

  currentUserBlocks.push({
    type: 'text',
    text: params.userText,
  });

  const conversationTurns = [
    ...recentMessages.map((msg) => ({
      type: msg.role === 'user' ? ('user_input' as const) : ('model_output' as const),
      content: [{ type: 'text' as const, text: msg.content }],
    })),
    {
      type: 'user_input' as const,
      content: currentUserBlocks,
    },
  ];

  const tools: Array<Record<string, unknown>> = [...ASSISTANT_FUNCTION_TOOLS];
  if (params.enableWebSearch) {
    tools.unshift({ type: 'google_search' });
  }

  let currentInteraction = await createInteractionWithRetry(
    client,
    {
      model: 'gemini-4-hydrogen',
      input: conversationTurns,
      system_instruction: systemInstruction,
      tools,
    },
    { allowModelFallback: true, usedWebSearch: params.enableWebSearch }
  );

  const activeModel = (currentInteraction as { model?: string }).model || 'gemini-4-hydrogen';

  const allSources = new Map<string, GroundedSource>();
  for (const s of extractSourcesFromInteraction(currentInteraction as never)) {
    allSources.set(s.url, s);
  }

  const toolEvents: ToolEvent[] = [];

  // Allow up to 3 rounds of tool execution per user turn
  for (let round = 0; round < 3; round++) {
    const functionCalls = (currentInteraction.steps ?? []).filter(
      (step): step is Extract<typeof step, { type: 'function_call' }> =>
        step.type === 'function_call'
    );
    if (functionCalls.length === 0) break;

    const resultSteps = functionCalls.map((call) => {
      const args =
        call.arguments && typeof call.arguments === 'object'
          ? (call.arguments as Record<string, unknown>)
          : {};
      const { output, event } = executeToolCall(call.name, args);
      toolEvents.push(event);
      return {
        type: 'function_result' as const,
        call_id: call.id,
        name: call.name,
        result: JSON.stringify(output),
      };
    });

    currentInteraction = await createInteractionWithRetry(
      client,
      {
        model: activeModel,
        previous_interaction_id: currentInteraction.id,
        input: resultSteps,
        system_instruction: systemInstruction,
        tools,
      },
      { allowModelFallback: false, usedWebSearch: params.enableWebSearch }
    );

    for (const s of extractSourcesFromInteraction(currentInteraction as never)) {
      allSources.set(s.url, s);
    }
  }

  const replyText =
    currentInteraction.output_text?.trim() ||
    'Understood. Please review the action details above.';

  return {
    replyText,
    sources: Array.from(allSources.values()),
    toolEvents,
    modelUsed: activeModel,
  };
}

export async function analyzeUploadedDocument(params: {
  name: string;
  mimeType: string;
  textContent?: string | null;
  base64Data?: string | null;
  prompt?: string;
}): Promise<string> {
  const client = getAiClient();
  const blocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
    | { type: 'document'; mime_type: string; data: string }
  > = [];

  if (params.mimeType.startsWith('image/') && params.base64Data) {
    blocks.push({ type: 'image', mime_type: params.mimeType, data: params.base64Data });
  } else if (params.mimeType === 'application/pdf' && params.base64Data) {
    blocks.push({ type: 'document', mime_type: params.mimeType, data: params.base64Data });
  } else if (params.textContent) {
    blocks.push({
      type: 'text',
      text: `Document "${params.name}" (${params.mimeType}):\n\n${params.textContent.slice(0, 60000)}`,
    });
  } else {
    throw new GeminiApiError('Unsupported or empty file content for analysis.', 400);
  }

  blocks.push({
    type: 'text',
    text:
      params.prompt ||
      'Analyze this document thoroughly. Provide a structured executive summary, key facts/metrics, and recommended action items.',
  });

  const interaction = await createInteractionWithRetry(client, {
    model: 'gemini-4-hydrogen',
    input: blocks,
    system_instruction: buildSystemInstruction(),
    store: false,
  });

  return interaction.output_text?.trim() || 'Document analyzed, but no summary text was returned.';
}

export async function transcribeAudioBuffer(params: {
  base64Audio: string;
  mimeType: string;
  languageHint?: string;
}): Promise<string> {
  const client = getAudioAiClient();
  try {
    const interaction = await createInteractionWithRetry(
      client,
      {
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: params.base64Audio,
            mime_type: params.mimeType,
          },
          {
            type: 'text',
            text: params.languageHint
              ? `Transcribe this spoken audio accurately. Expected language may be ${params.languageHint} (English, Filipino/Tagalog, or Taglish). Return only the transcript.`
              : 'Transcribe this spoken audio accurately (supports English, Filipino/Tagalog, and Taglish). Return only the transcript.',
          },
        ],
        store: false,
      },
      { allowModelFallback: false }
    );
    return interaction.output_text?.trim() || '';
  } catch (err) {
    throw formatGeminiError(err);
  }
}

export async function synthesizeSpeechWav(params: {
  text: string;
  voice?: string;
  language?: string;
}): Promise<{ base64Wav: string; mimeType: string }> {
  const client = getAudioAiClient();
  const cleanText = params.text
    .replace(/```[\s\S]*?```/g, ' Code snippet omitted. ')
    .replace(/[*_`#>-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2200);

  if (!cleanText) {
    throw new GeminiApiError('No speakable text provided.', 400);
  }

  const voice = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'].includes(params.voice || '')
    ? (params.voice as string)
    : 'Charon';

  try {
    const interaction = await createInteractionWithRetry(
      client,
      {
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text: cleanText,
            annotations: [
              {
                type: 'speech_metadata',
                style: 'Calm, intelligent, composed futuristic personal assistant',
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: params.language === 'fil' ? 'fil-PH' : 'en-US',
              voice,
            },
          ],
        },
        store: false,
      },
      { allowModelFallback: false }
    );

    const audio = interaction.output_audio;
    if (!audio?.data) {
      throw new GeminiApiError('TTS engine did not return audio data.', 502);
    }
    return {
      base64Wav: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
    };
  } catch (err) {
    throw formatGeminiError(err);
  }
}

export async function generateSocialDraftContent(params: {
  platform: 'youtube' | 'facebook';
  topic: string;
  language: LanguageMode;
  tone?: string;
}): Promise<{ title: string; body: string; tags: string }> {
  const client = getAiClient();
  const langLabel =
    params.language === 'fil'
      ? 'Filipino (Tagalog)'
      : params.language === 'taglish'
        ? 'natural Taglish'
        : 'English';

  const prompt =
    params.platform === 'youtube'
      ? `Generate YouTube video metadata in ${langLabel} for this topic: "${params.topic}". Tone: ${params.tone || 'engaging and professional'}. Return JSON with fields: title (string, <= 95 chars), body (string, full YouTube description with hook and timestamps template), tags (string, comma-separated SEO tags).`
      : `Generate a Facebook Page post in ${langLabel} for this topic: "${params.topic}". Tone: ${params.tone || 'clear, engaging, and community-friendly'}. Return JSON with fields: title (string, short internal campaign label), body (string, complete Facebook Page post copy with CTA), tags (string, comma-separated hashtags).`;

  const interaction = await createInteractionWithRetry(client, {
    model: 'gemini-4-hydrogen',
    input: prompt,
    system_instruction: 'Return strictly valid JSON matching the requested schema.',
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          body: { type: 'string' },
          tags: { type: 'string' },
        },
        required: ['title', 'body', 'tags'],
      },
    },
    store: false,
  });

  const raw = interaction.output_text?.trim() || '{}';
  const parsed = JSON.parse(raw) as { title?: string; body?: string; tags?: string };
  return {
    title: parsed.title || params.topic,
    body: parsed.body || '',
    tags: parsed.tags || '',
  };
}
