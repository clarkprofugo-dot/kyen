export type LanguageMode = 'auto' | 'en' | 'fil' | 'taglish';
export type PersonalityPreset = 'jarvis' | 'executive' | 'taglish_companion' | 'architect';
export type VerbosityLevel = 'concise' | 'balanced' | 'detailed';
export type TtsEngine = 'gemini' | 'browser';
export type TtsVoice = 'Charon' | 'Fenrir' | 'Kore' | 'Puck' | 'Zephyr';

export type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'error';

export type ActiveTab =
  | 'assistant'
  | 'notes'
  | 'tasks'
  | 'utilities'
  | 'integrations'
  | 'settings';

export interface GroundedSource {
  url: string;
  title?: string;
}

export interface MessageAttachment {
  id: string;
  name: string;
  mime_type: string;
  size: number;
}

export interface ToolEvent {
  name: string;
  summary: string;
  status: 'executed' | 'requires_confirmation' | 'cancelled' | 'failed';
  pendingAction?: PendingConfirmation;
}

export interface PendingConfirmation {
  id: string;
  action: 'delete_note' | 'delete_task' | 'delete_memory' | 'delete_conversation' | 'publish_social' | 'update_integration';
  title: string;
  description: string;
  payload: Record<string, unknown>;
}

export interface Conversation {
  id: string;
  title: string;
  language: LanguageMode;
  created_at: string;
  updated_at: string;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  sources?: GroundedSource[];
  attachments?: MessageAttachment[];
  tool_events?: ToolEvent[];
  created_at: string;
}

export interface Note {
  id: string;
  title: string;
  content: string;
  category: string;
  pinned: boolean;
  created_at: string;
  updated_at: string;
}

export interface Memory {
  id: string;
  key: string;
  value: string;
  category: string;
  created_at: string;
  updated_at: string;
}

export interface TaskItem {
  id: string;
  title: string;
  description: string;
  priority: 'low' | 'medium' | 'high';
  status: 'pending' | 'in_progress' | 'completed';
  due_at: string | null;
  reminder_at: string | null;
  reminder_notified: boolean;
  created_at: string;
  updated_at: string;
}

export interface DocumentRecord {
  id: string;
  name: string;
  mime_type: string;
  size: number;
  text_content: string | null;
  analysis_summary: string | null;
  created_at: string;
}

export interface CalcHistoryItem {
  id: string;
  expression: string;
  result: string;
  created_at: string;
}

export interface AssistantSettings {
  assistant_name: string;
  personality_preset: PersonalityPreset;
  custom_instructions: string;
  language_mode: LanguageMode;
  verbosity: VerbosityLevel;
  auto_speak: boolean;
  tts_engine: TtsEngine;
  tts_voice: TtsVoice;
  web_search_default: boolean;
  timezone: string;
}

export interface SocialDraft {
  id: string;
  platform: 'youtube' | 'facebook';
  action_type: 'video_metadata' | 'post' | 'scheduled_post';
  title: string;
  body: string;
  tags: string;
  scheduled_for: string | null;
  status: 'draft' | 'queued' | 'published' | 'failed';
  external_note: string;
  created_at: string;
  updated_at: string;
}

export interface IntegrationStatus {
  platform: 'youtube' | 'facebook';
  credentials_configured: boolean;
  missing_env_vars: string[];
  account_label: string;
  channel_or_page_id: string;
  auto_confirm_required: boolean;
  updated_at: string;
}
