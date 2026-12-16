import React, { useEffect, useState } from 'react';
import { Save, ShieldCheck, Sliders, Volume2 } from 'lucide-react';
import { api } from '../api/client';
import type {
  AssistantSettings,
  LanguageMode,
  PersonalityPreset,
  TtsEngine,
  TtsVoice,
  VerbosityLevel,
} from '../types';

interface SettingsViewProps {
  settings: AssistantSettings;
  geminiConfigured: boolean;
  onSaved: (updated: AssistantSettings) => void;
  onOpenIntegrations?: () => void;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  geminiConfigured,
  onSaved,
  onOpenIntegrations,
  onError,
  onSuccess,
}) => {
  const [form, setForm] = useState<AssistantSettings>(settings);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const { settings: updated } = await api.updateSettings(form);
      onSaved(updated);
      onSuccess('Assistant settings saved.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-slate-100">Settings & Personality</h1>
          <p className="mt-1 text-sm text-slate-400">
            Customize Anthony’s voice, language preference, tone, and reasoning style.
          </p>
        </div>

        <form onSubmit={handleSave} className="space-y-6">
          {/* Personality & Language */}
          <div className="rounded-2xl border border-slate-800 bg-[#0A111F] p-5 space-y-4">
            <div className="flex items-center gap-2 text-base font-semibold text-slate-100">
              <Sliders className="h-4 w-4 text-cyan-400" />
              <h2>Identity & Language</h2>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  Assistant Name
                </label>
                <input
                  type="text"
                  value={form.assistant_name}
                  onChange={(e) => setForm({ ...form, assistant_name: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  Personality Preset
                </label>
                <select
                  value={form.personality_preset}
                  onChange={(e) =>
                    setForm({ ...form, personality_preset: e.target.value as PersonalityPreset })
                  }
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100"
                >
                  <option value="jarvis">JARVIS Classic (Calm & Intelligent)</option>
                  <option value="executive">Executive Concise (High-Signal)</option>
                  <option value="taglish_companion">Warm Taglish Companion</option>
                  <option value="architect">Technical Architect (Deep Detail)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  Default Language
                </label>
                <select
                  value={form.language_mode}
                  onChange={(e) =>
                    setForm({ ...form, language_mode: e.target.value as LanguageMode })
                  }
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100"
                >
                  <option value="auto">Auto-Detect (English / Filipino / Taglish)</option>
                  <option value="en">English</option>
                  <option value="fil">Filipino (Tagalog)</option>
                  <option value="taglish">Taglish</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  Response Verbosity
                </label>
                <select
                  value={form.verbosity}
                  onChange={(e) =>
                    setForm({ ...form, verbosity: e.target.value as VerbosityLevel })
                  }
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100"
                >
                  <option value="concise">Concise</option>
                  <option value="balanced">Balanced</option>
                  <option value="detailed">Detailed</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  Primary Timezone
                </label>
                <select
                  value={form.timezone}
                  onChange={(e) => setForm({ ...form, timezone: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100"
                >
                  <option value="Asia/Manila">Asia/Manila (PHT)</option>
                  <option value="UTC">UTC</option>
                  <option value="America/Los_Angeles">America/Los_Angeles (PT)</option>
                  <option value="America/New_York">America/New_York (ET)</option>
                  <option value="Europe/London">Europe/London (UK)</option>
                  <option value="Asia/Tokyo">Asia/Tokyo (JST)</option>
                </select>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-[#050911] px-4 py-3">
                <div>
                  <span className="block text-sm font-medium text-slate-200">
                    Web Search Grounding by Default
                  </span>
                  <span className="text-xs text-slate-400">
                    Include live Google Search citations
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={form.web_search_default}
                  onChange={(e) => setForm({ ...form, web_search_default: e.target.checked })}
                  className="h-5 w-5 accent-cyan-400"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1.5">
                Custom System Instructions
              </label>
              <textarea
                rows={3}
                value={form.custom_instructions}
                onChange={(e) => setForm({ ...form, custom_instructions: e.target.value })}
                placeholder="e.g. Address me as Boss, prioritize actionable bullet points, or use Philippine Peso (PHP) for budgets."
                className="w-full rounded-xl border border-slate-800 bg-[#050911] p-3.5 text-sm text-slate-100"
              />
            </div>
          </div>

          {/* Voice & Speech Synthesis */}
          <div className="rounded-2xl border border-slate-800 bg-[#0A111F] p-5 space-y-4">
            <div className="flex items-center gap-2 text-base font-semibold text-slate-100">
              <Volume2 className="h-4 w-4 text-cyan-400" />
              <h2>Voice & Text-to-Speech</h2>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  TTS Engine
                </label>
                <select
                  value={form.tts_engine}
                  onChange={(e) => setForm({ ...form, tts_engine: e.target.value as TtsEngine })}
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100"
                >
                  <option value="gemini">Neural Cloud TTS (Recommended)</option>
                  <option value="browser">Browser Speech Synthesis (Offline)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  Neural Voice Profile
                </label>
                <select
                  value={form.tts_voice}
                  onChange={(e) => setForm({ ...form, tts_voice: e.target.value as TtsVoice })}
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100"
                >
                  <option value="Charon">Charon (Deep & Composed)</option>
                  <option value="Fenrir">Fenrir (Crisp & Authoritative)</option>
                  <option value="Puck">Puck (Energetic)</option>
                  <option value="Kore">Kore (Warm & Clear)</option>
                  <option value="Zephyr">Zephyr (Smooth & Calm)</option>
                </select>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-[#050911] px-4 py-3">
                <div>
                  <span className="block text-sm font-medium text-slate-200">Auto-Speak Replies</span>
                  <span className="text-xs text-slate-400">Read responses aloud</span>
                </div>
                <input
                  type="checkbox"
                  checked={form.auto_speak}
                  onChange={(e) => setForm({ ...form, auto_speak: e.target.checked })}
                  className="h-5 w-5 accent-cyan-400"
                />
              </div>
            </div>
          </div>

          {/* Server Security & Runtime Overview (Read-only, no API key fields) */}
          <div className="rounded-2xl border border-slate-800 bg-[#0A111F] p-5">
            <div className="flex items-center gap-2 text-base font-semibold text-slate-100">
              <ShieldCheck className="h-4 w-4 text-cyan-400" />
              <h2>Server Security & Persistence</h2>
            </div>
            <p className="mt-2 text-sm text-slate-400 leading-relaxed">
              API credentials remain isolated in server-side environment variables and are never sent to the browser. All conversations, notes, memories, tasks, calculations, and integration drafts persist in SQLite.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
              <span className={geminiConfigured ? 'text-emerald-400' : 'text-amber-300'}>
                AI Engine: {geminiConfigured ? 'Configured on Server' : 'Awaiting Server Secret (GEMINI_API_KEY)'}
              </span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-slate-400">Confirmation Gate: Enabled for Deletes & Publishing</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            {onOpenIntegrations ? (
              <button
                type="button"
                onClick={onOpenIntegrations}
                className="min-h-[44px] rounded-xl border border-slate-700 bg-[#0A111F] px-4 py-2.5 text-sm font-medium text-cyan-300 hover:bg-slate-800"
              >
                Manage YouTube & Facebook Integrations
              </button>
            ) : (
              <span />
            )}
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-6 py-2.5 text-sm font-semibold text-slate-950 hover:from-cyan-400 hover:to-blue-500 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              <span>{saving ? 'Saving...' : 'Save Settings'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
