import type {
  AssistantSettings,
  CalcHistoryItem,
  ChatMessage,
  Conversation,
  DocumentRecord,
  IntegrationStatus,
  LanguageMode,
  Memory,
  Note,
  SocialDraft,
  TaskItem,
} from '../types';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
    ...options,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed with status ${res.status}`);
  }
  return data as T;
}

export const api = {
  health: () =>
    request<{ status: string; assistant: string; geminiConfigured: boolean; timestamp: string }>('/api/health'),

  // Conversations & Chat
  listConversations: () => request<{ conversations: Conversation[] }>('/api/conversations'),
  createConversation: (title?: string, language?: LanguageMode) =>
    request<{ conversation: Conversation }>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ title, language }),
    }),
  updateConversation: (id: string, data: { title?: string; language?: LanguageMode }) =>
    request<{ conversation: Conversation }>(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteConversation: (id: string) =>
    request<{ deleted: boolean }>(`/api/conversations/${encodeURIComponent(id)}?confirmed=true`, {
      method: 'DELETE',
    }),
  listMessages: (conversationId: string) =>
    request<{ messages: ChatMessage[] }>(`/api/conversations/${encodeURIComponent(conversationId)}/messages`),

  sendChat: (payload: {
    conversationId: string;
    message: string;
    enableWebSearch: boolean;
    language?: LanguageMode;
    attachmentIds?: string[];
  }) =>
    request<{ userMessage: ChatMessage; assistantMessage: ChatMessage }>('/api/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  confirmAction: (payload: { action: string; id: string; confirmed: boolean }) =>
    request<{ ok: boolean; message: string }>('/api/actions/confirm', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Voice
  transcribeAudio: (payload: { base64Audio: string; mimeType: string; languageHint?: string }) =>
    request<{ transcript: string }>('/api/audio/transcribe', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  synthesizeSpeech: (payload: { text: string; voice?: string; language?: string }) =>
    request<{ base64Wav: string; mimeType: string }>('/api/audio/tts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Notes & Memories
  listNotes: () => request<{ notes: Note[] }>('/api/notes'),
  createNote: (payload: { title: string; content: string; category?: string; pinned?: boolean }) =>
    request<{ note: Note }>('/api/notes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateNote: (id: string, payload: Partial<Pick<Note, 'title' | 'content' | 'category' | 'pinned'>>) =>
    request<{ note: Note }>(`/api/notes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteNote: (id: string) =>
    request<{ deleted: boolean }>(`/api/notes/${encodeURIComponent(id)}?confirmed=true`, {
      method: 'DELETE',
    }),

  listMemories: () => request<{ memories: Memory[] }>('/api/memories'),
  createMemory: (payload: { key: string; value: string; category?: string }) =>
    request<{ memory: Memory }>('/api/memories', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteMemory: (id: string) =>
    request<{ deleted: boolean }>(`/api/memories/${encodeURIComponent(id)}?confirmed=true`, {
      method: 'DELETE',
    }),

  // Tasks & Reminders
  listTasks: () => request<{ tasks: TaskItem[] }>('/api/tasks'),
  createTask: (payload: {
    title: string;
    description?: string;
    priority?: 'low' | 'medium' | 'high';
    due_at?: string | null;
    reminder_at?: string | null;
  }) =>
    request<{ task: TaskItem }>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateTask: (
    id: string,
    payload: Partial<Pick<TaskItem, 'title' | 'description' | 'priority' | 'status' | 'due_at' | 'reminder_at' | 'reminder_notified'>>
  ) =>
    request<{ task: TaskItem }>(`/api/tasks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteTask: (id: string) =>
    request<{ deleted: boolean }>(`/api/tasks/${encodeURIComponent(id)}?confirmed=true`, {
      method: 'DELETE',
    }),

  // Documents
  listDocuments: () => request<{ documents: DocumentRecord[] }>('/api/documents'),
  uploadDocument: (payload: {
    name: string;
    mimeType: string;
    size: number;
    textContent?: string | null;
    base64Data?: string | null;
    autoAnalyze?: boolean;
    prompt?: string;
  }) =>
    request<{ document: DocumentRecord }>('/api/documents', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  analyzeDocument: (id: string, prompt?: string) =>
    request<{ analysis_summary: string }>(`/api/documents/${encodeURIComponent(id)}/analyze`, {
      method: 'POST',
      body: JSON.stringify({ prompt }),
    }),
  deleteDocument: (id: string) =>
    request<{ deleted: boolean }>(`/api/documents/${encodeURIComponent(id)}?confirmed=true`, {
      method: 'DELETE',
    }),

  // Calculator
  getCalcHistory: () => request<{ history: CalcHistoryItem[] }>('/api/calculator/history'),
  evaluateCalc: (expression: string) =>
    request<{ item: CalcHistoryItem }>('/api/calculator/evaluate', {
      method: 'POST',
      body: JSON.stringify({ expression }),
    }),
  clearCalcHistory: () =>
    request<{ cleared: boolean }>('/api/calculator/history?confirmed=true', {
      method: 'DELETE',
    }),

  // Settings
  getSettings: () => request<{ settings: AssistantSettings }>('/api/settings'),
  updateSettings: (settings: Partial<AssistantSettings>) =>
    request<{ settings: AssistantSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),

  // Integrations
  getIntegrations: () =>
    request<{ integrations: IntegrationStatus[]; drafts: SocialDraft[] }>('/api/integrations'),
  updateIntegrationConfig: (
    platform: 'youtube' | 'facebook',
    payload: { account_label: string; channel_or_page_id: string; auto_confirm_required: boolean; confirmed: boolean }
  ) =>
    request<{ integrations: IntegrationStatus[] }>(`/api/integrations/${platform}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  generateSocialDraft: (payload: {
    platform: 'youtube' | 'facebook';
    topic: string;
    language: LanguageMode;
    tone?: string;
  }) =>
    request<{ draft: SocialDraft }>('/api/integrations/generate-draft', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  saveSocialDraft: (payload: {
    platform: 'youtube' | 'facebook';
    action_type: 'video_metadata' | 'post' | 'scheduled_post';
    title: string;
    body: string;
    tags: string;
    scheduled_for?: string | null;
  }) =>
    request<{ draft: SocialDraft }>('/api/integrations/drafts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  publishSocialDraft: (id: string) =>
    request<{ published: boolean; message: string; draft?: SocialDraft }>(
      `/api/integrations/drafts/${encodeURIComponent(id)}/publish`,
      {
        method: 'POST',
        body: JSON.stringify({ confirmed: true }),
      }
    ),
  deleteSocialDraft: (id: string) =>
    request<{ deleted: boolean }>(`/api/integrations/drafts/${encodeURIComponent(id)}?confirmed=true`, {
      method: 'DELETE',
    }),
};
