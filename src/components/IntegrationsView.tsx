import React, { useState } from 'react';
import { CheckCircle2, Send, Sparkles, Trash2, Tv, Share2, AlertCircle } from 'lucide-react';
import { api } from '../api/client';
import type { IntegrationStatus, LanguageMode, SocialDraft } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

interface IntegrationsViewProps {
  integrations: IntegrationStatus[];
  drafts: SocialDraft[];
  defaultLanguage: LanguageMode;
  onRefresh: () => void;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

export const IntegrationsView: React.FC<IntegrationsViewProps> = ({
  integrations,
  drafts,
  defaultLanguage,
  onRefresh,
  onError,
  onSuccess,
}) => {
  const [platform, setPlatform] = useState<'youtube' | 'facebook'>('youtube');
  const [topic, setTopic] = useState('');
  const [language, setLanguage] = useState<LanguageMode>(defaultLanguage);
  const [tone, setTone] = useState('Intelligent & engaging');
  const [generating, setGenerating] = useState(false);

  // Manual draft fields
  const [manualTitle, setManualTitle] = useState('');
  const [manualBody, setManualBody] = useState('');
  const [manualTags, setManualTags] = useState('');
  const [savingDraft, setSavingDraft] = useState(false);

  // Account config editing
  const [editingPlatform, setEditingPlatform] = useState<'youtube' | 'facebook' | null>(null);
  const [accountLabel, setAccountLabel] = useState('');
  const [channelOrPageId, setChannelOrPageId] = useState('');
  const [confirmAccountSave, setConfirmAccountSave] = useState(false);
  const [savingAccount, setSavingAccount] = useState(false);

  // Publish or delete draft confirmation
  const [pendingPublish, setPendingPublish] = useState<SocialDraft | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<SocialDraft | null>(null);
  const [deleting, setDeleting] = useState(false);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim()) return;
    setGenerating(true);
    try {
      const { draft } = await api.generateSocialDraft({
        platform,
        topic: topic.trim(),
        language,
        tone,
      });
      setTopic('');
      onSuccess(`Generated ${platform === 'youtube' ? 'YouTube' : 'Facebook'} draft "${draft.title}".`);
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to generate draft.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualBody.trim()) return;
    setSavingDraft(true);
    try {
      await api.saveSocialDraft({
        platform,
        action_type: platform === 'youtube' ? 'video_metadata' : 'post',
        title: manualTitle.trim(),
        body: manualBody.trim(),
        tags: manualTags.trim(),
      });
      setManualTitle('');
      setManualBody('');
      setManualTags('');
      onSuccess('Draft saved locally.');
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save draft.');
    } finally {
      setSavingDraft(false);
    }
  };

  const executePublish = async () => {
    if (!pendingPublish) return;
    setPublishing(true);
    try {
      const res = await api.publishSocialDraft(pendingPublish.id);
      setPendingPublish(null);
      onSuccess(res.message);
      onRefresh();
    } catch (err) {
      setPendingPublish(null);
      onError(err instanceof Error ? err.message : 'External publishing did not complete.');
      onRefresh();
    } finally {
      setPublishing(false);
    }
  };

  const executeDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.deleteSocialDraft(pendingDelete.id);
      setPendingDelete(null);
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to delete draft.');
    } finally {
      setDeleting(false);
    }
  };

  const executeAccountSave = async () => {
    if (!editingPlatform) return;
    setSavingAccount(true);
    try {
      await api.updateIntegrationConfig(editingPlatform, {
        account_label: accountLabel,
        channel_or_page_id: channelOrPageId,
        auto_confirm_required: true,
        confirmed: true,
      });
      setConfirmAccountSave(false);
      setEditingPlatform(null);
      onSuccess('Integration account settings updated.');
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update integration account.');
    } finally {
      setSavingAccount(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-slate-100">Creator & Social Integrations</h1>
          <p className="mt-1 text-sm text-slate-400">
            Integration-ready command hub for YouTube Studio and Facebook Page management. All external publishing requires explicit confirmation.
          </p>
        </div>

        {/* Connector Readiness Cards */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {integrations.map((conn) => (
            <div
              key={conn.platform}
              className="rounded-2xl border border-slate-800 bg-[#0A111F] p-5 space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
                    {conn.platform === 'youtube' ? (
                      <Tv className="h-5 w-5" />
                    ) : (
                      <Share2 className="h-5 w-5" />
                    )}
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-slate-100">
                      {conn.platform === 'youtube' ? 'YouTube Studio' : 'Facebook Page Manager'}
                    </h2>
                    <p className="text-xs text-slate-400">
                      {conn.account_label || 'Unconfigured label'}
                      {conn.channel_or_page_id ? ` · ID: ${conn.channel_or_page_id}` : ''}
                    </p>
                  </div>
                </div>

                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                    conn.credentials_configured ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {conn.credentials_configured ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Server Credentials Active</span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="h-3.5 w-3.5" />
                      <span>Draft Mode (No OAuth Env)</span>
                    </>
                  )}
                </span>
              </div>

              {!conn.credentials_configured && (
                <p className="text-xs leading-relaxed text-slate-400">
                  Live publishing requires server environment variables:{' '}
                  <span className="font-mono-data text-slate-300">
                    {conn.missing_env_vars.join(', ')}
                  </span>
                  . You can draft, generate, and queue posts locally right now.
                </p>
              )}

              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setEditingPlatform(conn.platform);
                    setAccountLabel(conn.account_label);
                    setChannelOrPageId(conn.channel_or_page_id);
                  }}
                  className="min-h-[38px] rounded-xl border border-slate-700 px-3.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                >
                  Configure Account Metadata
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Optional Setup Guide for Connecting Later */}
        <details className="rounded-2xl border border-slate-800 bg-[#0A111F] p-5">
          <summary className="cursor-pointer select-none text-sm font-semibold text-cyan-300 hover:text-cyan-200">
            How to connect YouTube and Facebook later (optional)
          </summary>
          <div className="mt-4 grid grid-cols-1 gap-5 border-t border-slate-800 pt-4 text-xs leading-relaxed text-slate-300 md:grid-cols-2">
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-100">YouTube Studio (Google Cloud OAuth)</h3>
              <ol className="list-decimal space-y-1.5 pl-4 text-slate-400">
                <li>Create a project in Google Cloud Console and enable the YouTube Data API v3.</li>
                <li>Create OAuth 2.0 Client credentials and generate a refresh token with YouTube upload/manage scope.</li>
                <li>
                  Add <span className="font-mono-data text-slate-200">YOUTUBE_CLIENT_ID</span>,{' '}
                  <span className="font-mono-data text-slate-200">YOUTUBE_CLIENT_SECRET</span>, and{' '}
                  <span className="font-mono-data text-slate-200">YOUTUBE_REFRESH_TOKEN</span> to your server environment secrets and restart.
                </li>
              </ol>
            </div>
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-100">Facebook Page Manager (Meta Graph API)</h3>
              <ol className="list-decimal space-y-1.5 pl-4 text-slate-400">
                <li>Create an app in Meta for Developers and add the Pages API product.</li>
                <li>Generate a Page Access Token with <span className="font-mono-data text-slate-200">pages_manage_posts</span> and <span className="font-mono-data text-slate-200">pages_read_engagement</span> permissions.</li>
                <li>
                  Add <span className="font-mono-data text-slate-200">FACEBOOK_PAGE_ID</span> and{' '}
                  <span className="font-mono-data text-slate-200">FACEBOOK_PAGE_ACCESS_TOKEN</span> to your server environment secrets and restart.
                </li>
              </ol>
            </div>
          </div>
        </details>

        {/* Account Metadata Edit Inline Drawer */}
        {editingPlatform && (
          <div className="rounded-2xl border border-cyan-500/30 bg-[#0A111F] p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-100">
              Update {editingPlatform === 'youtube' ? 'YouTube Studio' : 'Facebook Page'} Metadata
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Account Label</label>
                <input
                  type="text"
                  value={accountLabel}
                  onChange={(e) => setAccountLabel(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  {editingPlatform === 'youtube' ? 'Channel ID' : 'Facebook Page ID'}
                </label>
                <input
                  type="text"
                  value={channelOrPageId}
                  onChange={(e) => setChannelOrPageId(e.target.value)}
                  placeholder="Optional reference ID"
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingPlatform(null)}
                className="min-h-[40px] rounded-xl border border-slate-700 px-4 text-xs font-medium text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => setConfirmAccountSave(true)}
                className="min-h-[40px] rounded-xl bg-cyan-500 px-4 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
              >
                Review & Save
              </button>
            </div>
          </div>
        )}

        {/* Content Generator + Draft Queue */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-5 space-y-6">
            <form
              onSubmit={handleGenerate}
              className="rounded-2xl border border-slate-800 bg-[#0A111F] p-5 space-y-4"
            >
              <div className="flex items-center gap-2 text-base font-semibold text-slate-100">
                <Sparkles className="h-4 w-4 text-cyan-400" />
                <h2>AI Content Draft Studio</h2>
              </div>

              <div className="flex items-center rounded-xl border border-slate-800 bg-[#050911] p-1">
                {(['youtube', 'facebook'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPlatform(p)}
                    className={`min-h-[38px] flex-1 rounded-lg text-xs font-medium capitalize transition-colors ${
                      platform === p
                        ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/30'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {p === 'youtube' ? 'YouTube Video' : 'Facebook Post'}
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Topic or Brief</label>
                <textarea
                  rows={3}
                  required
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="e.g. 5 ways AI assistants save 10 hours a week for Filipino freelancers"
                  className="w-full rounded-xl border border-slate-800 bg-[#050911] p-3 text-sm text-slate-100 focus:border-cyan-500/50 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1.5">Language</label>
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value as LanguageMode)}
                    className="min-h-[42px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3 text-sm text-slate-100"
                  >
                    <option value="en">English</option>
                    <option value="fil">Filipino</option>
                    <option value="taglish">Taglish</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1.5">Tone</label>
                  <input
                    type="text"
                    value={tone}
                    onChange={(e) => setTone(e.target.value)}
                    className="min-h-[42px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3 text-sm text-slate-100"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={generating}
                className="min-h-[44px] w-full rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-sm font-semibold text-slate-950 hover:from-cyan-400 hover:to-blue-500 disabled:opacity-50"
              >
                {generating ? 'Generating Draft...' : 'Generate AI Draft'}
              </button>
            </form>

            <form
              onSubmit={handleSaveManual}
              className="rounded-2xl border border-slate-800 bg-[#0A111F] p-5 space-y-3"
            >
              <h3 className="text-sm font-semibold text-slate-100">Manual Draft Composer</h3>
              <input
                type="text"
                value={manualTitle}
                onChange={(e) => setManualTitle(e.target.value)}
                placeholder="Title or campaign label"
                className="min-h-[42px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3 text-sm text-slate-100"
              />
              <textarea
                rows={3}
                required
                value={manualBody}
                onChange={(e) => setManualBody(e.target.value)}
                placeholder="Write post copy or video description..."
                className="w-full rounded-xl border border-slate-800 bg-[#050911] p-3 text-sm text-slate-100"
              />
              <input
                type="text"
                value={manualTags}
                onChange={(e) => setManualTags(e.target.value)}
                placeholder="Tags / hashtags (comma-separated)"
                className="min-h-[42px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3 text-sm text-slate-100"
              />
              <button
                type="submit"
                disabled={savingDraft}
                className="min-h-[42px] w-full rounded-xl border border-slate-700 bg-slate-900 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                Save Manual Draft
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 space-y-4">
            <h2 className="text-base font-semibold text-slate-100">Draft & Publishing Queue</h2>
            {drafts.length === 0 ? (
              <div className="rounded-2xl border border-slate-800 bg-[#0A111F] p-8 text-center text-sm text-slate-400">
                No drafts yet. Generate a YouTube or Facebook draft on the left or ask Anthony in chat.
              </div>
            ) : (
              drafts.map((draft) => (
                <div
                  key={draft.id}
                  className="rounded-2xl border border-slate-800 bg-[#0A111F] p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-slate-400">
                        <span className="font-semibold uppercase text-cyan-300">
                          {draft.platform}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="capitalize">{draft.status}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-data">
                          {new Date(draft.updated_at).toLocaleString()}
                        </span>
                      </div>
                      <h3 className="mt-1 text-base font-semibold text-slate-100">
                        {draft.title || 'Untitled Draft'}
                      </h3>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPendingPublish(draft)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-cyan-500/15 border border-cyan-500/30 px-3 text-xs font-medium text-cyan-200 hover:bg-cyan-500/25"
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span>Publish</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDelete(draft)}
                        aria-label="Delete draft"
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-red-500/10 hover:text-red-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <p className="whitespace-pre-wrap rounded-xl border border-slate-800/80 bg-[#050911] p-3.5 text-sm text-slate-300 leading-relaxed">
                    {draft.body}
                  </p>

                  {draft.tags && (
                    <p className="text-xs text-slate-400">Tags: {draft.tags}</p>
                  )}
                  {draft.external_note && (
                    <p className="text-xs text-amber-300/90">{draft.external_note}</p>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingPublish)}
        title={`Publish to ${pendingPublish?.platform === 'youtube' ? 'YouTube Studio' : 'Facebook Page'}?`}
        description={`Confirming will attempt to publish "${pendingPublish?.title || 'this draft'}" using your server-configured credentials. If credentials are not configured, the draft will remain safely saved locally.`}
        confirmLabel="Confirm Publish"
        destructive={false}
        loading={publishing}
        onConfirm={executePublish}
        onCancel={() => setPendingPublish(null)}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete draft?"
        description={`Are you sure you want to delete "${pendingDelete?.title || 'this draft'}"?`}
        confirmLabel="Delete Draft"
        loading={deleting}
        onConfirm={executeDelete}
        onCancel={() => setPendingDelete(null)}
      />

      <ConfirmDialog
        open={confirmAccountSave}
        title="Update external integration settings?"
        description={`Save changes to your ${editingPlatform === 'youtube' ? 'YouTube Studio' : 'Facebook Page'} integration metadata?`}
        confirmLabel="Save Settings"
        destructive={false}
        loading={savingAccount}
        onConfirm={executeAccountSave}
        onCancel={() => setConfirmAccountSave(false)}
      />
    </div>
  );
};
