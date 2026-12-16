import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Calculator,
  CheckCircle2,
  CheckSquare,
  Menu,
  MessageSquare,
  Plus,
  Search,
  Settings,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { api } from './api/client';
import { ChatWorkspace } from './components/ChatWorkspace';
import { ConfirmDialog } from './components/ConfirmDialog';
import { IntegrationsView } from './components/IntegrationsView';
import { NotesMemoryView } from './components/NotesMemoryView';
import { SettingsView } from './components/SettingsView';
import { TasksView } from './components/TasksView';
import { UtilitiesView } from './components/UtilitiesView';
import type {
  ActiveTab,
  AssistantSettings,
  CalcHistoryItem,
  ChatMessage,
  Conversation,
  DocumentRecord,
  IntegrationStatus,
  Memory,
  Note,
  OrbState,
  SocialDraft,
  TaskItem,
} from './types';

const DEFAULT_SETTINGS: AssistantSettings = {
  assistant_name: 'Anthony',
  personality_preset: 'jarvis',
  custom_instructions: '',
  language_mode: 'auto',
  verbosity: 'balanced',
  auto_speak: false,
  tts_engine: 'gemini',
  tts_voice: 'Charon',
  web_search_default: false,
  timezone: 'Asia/Manila',
};

const NAV_ITEMS: Array<{ id: ActiveTab; label: string; icon: typeof MessageSquare }> = [
  { id: 'assistant', label: 'Assistant', icon: MessageSquare },
  { id: 'notes', label: 'Notes & Memory', icon: BookOpen },
  { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  { id: 'utilities', label: 'Calculator & Time', icon: Calculator },
  { id: 'integrations', label: 'Integrations', icon: Share2 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('assistant');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const [orbState, setOrbState] = useState<OrbState>('idle');
  const [geminiConfigured, setGeminiConfigured] = useState(true);
  const [settings, setSettings] = useState<AssistantSettings>(DEFAULT_SETTINGS);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [convSearch, setConvSearch] = useState('');

  const [notes, setNotes] = useState<Note[]>([]);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [calcHistory, setCalcHistory] = useState<CalcHistoryItem[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationStatus[]>([]);
  const [drafts, setDrafts] = useState<SocialDraft[]>([]);

  const [banner, setBanner] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [pendingConvDelete, setPendingConvDelete] = useState<Conversation | null>(null);
  const [deletingConv, setDeletingConv] = useState(false);

  const showError = useCallback((text: string) => {
    setBanner({ type: 'error', text });
  }, []);

  const showSuccess = useCallback((text: string) => {
    setBanner({ type: 'success', text });
  }, []);

  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(() => setBanner(null), 6000);
    return () => clearTimeout(t);
  }, [banner]);

  const loadWorkspaceData = useCallback(async (retryCount = 0) => {
    try {
      const [
        healthRes,
        settingsRes,
        convRes,
        notesRes,
        memRes,
        docsRes,
        tasksRes,
        calcRes,
        intRes,
      ] = await Promise.all([
        api.health(),
        api.getSettings(),
        api.listConversations(),
        api.listNotes(),
        api.listMemories(),
        api.listDocuments(),
        api.listTasks(),
        api.getCalcHistory(),
        api.getIntegrations(),
      ]);

      setGeminiConfigured(healthRes.geminiConfigured);
      setSettings(settingsRes.settings);
      setConversations(convRes.conversations);
      setNotes(notesRes.notes);
      setMemories(memRes.memories);
      setDocuments(docsRes.documents);
      setTasks(tasksRes.tasks);
      setCalcHistory(calcRes.history);
      setIntegrations(intRes.integrations);
      setDrafts(intRes.drafts);

      setActiveConversationId((prev) => {
        if (prev && convRes.conversations.some((c) => c.id === prev)) return prev;
        return convRes.conversations[0]?.id || null;
      });
    } catch (err) {
      if (retryCount < 1) {
        setTimeout(() => {
          loadWorkspaceData(retryCount + 1);
        }, 1200);
        return;
      }
      showError(err instanceof Error ? err.message : 'Failed to initialize Anthony workspace.');
    }
  }, [showError]);

  const refreshConversations = useCallback(async () => {
    try {
      const { conversations: list } = await api.listConversations();
      setConversations(list);
    } catch {
      // Ignore transient refresh error
    }
  }, []);

  useEffect(() => {
    loadWorkspaceData();
  }, [loadWorkspaceData]);

  useEffect(() => {
    if (!activeConversationId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    api
      .listMessages(activeConversationId)
      .then((res) => {
        if (!cancelled) setMessages(res.messages);
      })
      .catch((err) => {
        if (!cancelled) showError(err instanceof Error ? err.message : 'Failed to load messages.');
      });
    return () => {
      cancelled = true;
    };
  }, [activeConversationId, showError]);

  const tasksRef = useRef<TaskItem[]>(tasks);
  tasksRef.current = tasks;

  // Task Reminder Watcher (runs every 30s without resetting interval on task edits)
  useEffect(() => {
    const checkReminders = () => {
      const nowMs = Date.now();
      tasksRef.current.forEach((task) => {
        if (
          task.status !== 'completed' &&
          task.reminder_at &&
          !task.reminder_notified &&
          new Date(task.reminder_at).getTime() <= nowMs
        ) {
          showSuccess(`Reminder: ${task.title}`);
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            new Notification('ANTHONY Reminder', { body: task.title });
          }
          api
            .updateTask(task.id, { reminder_notified: true })
            .then(() => {
              setTasks((prev) =>
                prev.map((t) => (t.id === task.id ? { ...t, reminder_notified: true } : t))
              );
            })
            .catch(() => {});
        }
      });
    };
    const interval = setInterval(checkReminders, 30000);
    return () => clearInterval(interval);
  }, [showSuccess]);

  const handleNewConversation = async () => {
    try {
      const { conversation } = await api.createConversation('New Session', settings.language_mode);
      setConversations((prev) => [conversation, ...prev]);
      setActiveConversationId(conversation.id);
      setActiveTab('assistant');
      setMobileDrawerOpen(false);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not create conversation.');
    }
  };

  const confirmDeleteConversation = async () => {
    if (!pendingConvDelete) return;
    setDeletingConv(true);
    try {
      await api.deleteConversation(pendingConvDelete.id);
      const remaining = conversations.filter((c) => c.id !== pendingConvDelete.id);
      setConversations(remaining);
      if (activeConversationId === pendingConvDelete.id) {
        if (remaining.length > 0) {
          setActiveConversationId(remaining[0].id);
        } else {
          const { conversation } = await api.createConversation('New Session', settings.language_mode);
          setConversations([conversation]);
          setActiveConversationId(conversation.id);
        }
      }
      setPendingConvDelete(null);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not delete conversation.');
    } finally {
      setDeletingConv(false);
    }
  };

  const activeConversation =
    conversations.find((c) => c.id === activeConversationId) || null;

  const filteredConversations = conversations.filter((c) =>
    c.title.toLowerCase().includes(convSearch.trim().toLowerCase())
  );

  const pendingTaskCount = tasks.filter((t) => t.status !== 'completed').length;

  const renderSidebarContent = (isDrawer = false) => (
    <div className="flex h-full flex-col bg-[#060B15] border-r border-slate-800/80">
      {/* Brand Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-4 border-b border-slate-800/80">
        <span className="font-display text-lg font-bold tracking-wider text-cyan-300 whitespace-nowrap">
          ANTHONY
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleNewConversation}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-cyan-500/15 border border-cyan-500/30 px-3 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Chat</span>
          </button>
          {isDrawer && (
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(false)}
              aria-label="Close navigation"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Primary Navigation */}
      <nav className="px-3 py-3 space-y-1 border-b border-slate-800/80" aria-label="Workspace">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileDrawerOpen(false);
              }}
              className={`min-h-[44px] w-full flex items-center justify-between rounded-xl px-3 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/30'
                  : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 border border-transparent'
              }`}
            >
              <span className="flex items-center gap-3 whitespace-nowrap">
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </span>
              {item.id === 'tasks' && pendingTaskCount > 0 && (
                <span className="font-mono-data text-xs text-cyan-300">{pendingTaskCount}</span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Conversation History */}
      <div className="flex-1 flex flex-col min-h-0 px-3 py-3">
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-xs font-medium text-slate-400">History</span>
          <span className="font-mono-data text-xs text-slate-500">{conversations.length}</span>
        </div>

        <div className="relative mb-2">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={convSearch}
            onChange={(e) => setConvSearch(e.target.value)}
            placeholder="Search chats..."
            className="min-h-[36px] w-full rounded-lg border border-slate-800 bg-[#0A111F] pl-8 pr-3 text-xs text-slate-200 placeholder:text-slate-500 focus:border-cyan-500/40 focus:outline-none"
          />
        </div>

        <div className="flex-1 overflow-y-auto space-y-1 pr-1">
          {filteredConversations.map((conv) => {
            const isSelected = conv.id === activeConversationId && activeTab === 'assistant';
            return (
              <div
                key={conv.id}
                className={`group flex items-center justify-between rounded-xl px-2.5 py-1.5 transition-colors ${
                  isSelected
                    ? 'bg-[#0F1B30] text-slate-100 border border-slate-700/80'
                    : 'text-slate-400 hover:bg-slate-800/40 hover:text-slate-200 border border-transparent'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveConversationId(conv.id);
                    setActiveTab('assistant');
                    setMobileDrawerOpen(false);
                  }}
                  className="min-h-[36px] flex-1 truncate text-left text-xs font-medium"
                >
                  {conv.title}
                </button>
                <button
                  type="button"
                  onClick={() => setPendingConvDelete(conv)}
                  aria-label={`Delete ${conv.title}`}
                  className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-slate-500 opacity-70 hover:bg-red-500/10 hover:text-red-400 hover:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#04070D] text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block lg:w-[272px] lg:shrink-0 h-full">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <div className="relative z-10 w-[290px] max-w-[88vw] h-full shadow-2xl">
            {renderSidebarContent(true)}
          </div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex flex-1 flex-col min-w-0 h-full">
        {/* Mobile Top App Bar (compact 52px) */}
        <header className="flex lg:hidden h-[52px] shrink-0 items-center justify-between border-b border-slate-800/80 bg-[#060B15]/95 px-3">
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            aria-label="Open menu"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-300 hover:bg-slate-800"
          >
            <Menu className="h-5 w-5" />
          </button>

          <span className="font-display text-base font-bold tracking-wider text-cyan-300">
            ANTHONY
          </span>

          <button
            type="button"
            onClick={handleNewConversation}
            aria-label="New chat"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-cyan-300 hover:bg-slate-800"
          >
            <Plus className="h-5 w-5" />
          </button>
        </header>

        {/* Global Alert Banner */}
        {banner && (
          <div
            role="status"
            className={`shrink-0 flex items-center justify-between gap-3 px-4 py-2.5 text-xs font-medium border-b ${
              banner.type === 'error'
                ? 'bg-red-950/70 border-red-800/80 text-red-200'
                : 'bg-cyan-950/70 border-cyan-800/80 text-cyan-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {banner.type === 'error' ? (
                <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-cyan-400" />
              )}
              <span className="truncate">{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Dismiss notification"
              className="shrink-0 text-slate-300 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Active Viewport */}
        <main className="flex-1 min-h-0 overflow-hidden pb-[64px] lg:pb-0">
          {activeTab === 'assistant' && (
            <ChatWorkspace
              conversation={activeConversation}
              messages={messages}
              settings={settings}
              orbState={orbState}
              setOrbState={setOrbState}
              onMessagesUpdated={setMessages}
              onConversationUpdated={refreshConversations}
              onDataMutated={loadWorkspaceData}
              onError={showError}
            />
          )}

          {activeTab === 'notes' && (
            <NotesMemoryView
              notes={notes}
              memories={memories}
              documents={documents}
              onRefresh={loadWorkspaceData}
              onError={showError}
            />
          )}

          {activeTab === 'tasks' && (
            <TasksView tasks={tasks} onRefresh={loadWorkspaceData} onError={showError} />
          )}

          {activeTab === 'utilities' && (
            <UtilitiesView
              timezone={settings.timezone}
              history={calcHistory}
              onRefreshHistory={loadWorkspaceData}
              onError={showError}
            />
          )}

          {activeTab === 'integrations' && (
            <IntegrationsView
              integrations={integrations}
              drafts={drafts}
              defaultLanguage={settings.language_mode}
              onRefresh={loadWorkspaceData}
              onError={showError}
              onSuccess={showSuccess}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              settings={settings}
              geminiConfigured={geminiConfigured}
              onSaved={(updated) => setSettings(updated)}
              onOpenIntegrations={() => setActiveTab('integrations')}
              onError={showError}
              onSuccess={showSuccess}
            />
          )}
        </main>

        {/* Mobile Bottom Tab Bar (Android thumb-zone navigation) */}
        <nav
          aria-label="Mobile navigation"
          className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-5 h-16 pb-safe bg-[#060B15]/95 backdrop-blur-md border-t border-slate-800/80 lg:hidden"
        >
          {(
            [
              { id: 'assistant', label: 'Chat', icon: MessageSquare },
              { id: 'notes', label: 'Notes', icon: BookOpen },
              { id: 'tasks', label: 'Tasks', icon: CheckSquare },
              { id: 'utilities', label: 'Tools', icon: Calculator },
              { id: 'settings', label: 'Settings', icon: Settings },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex flex-col items-center justify-center min-h-[44px] text-[10px] font-medium tracking-tight transition-colors ${
                  active ? 'text-cyan-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="mt-1">{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <ConfirmDialog
        open={Boolean(pendingConvDelete)}
        title="Delete conversation?"
        description={`Are you sure you want to permanently delete "${pendingConvDelete?.title}" and all its messages?`}
        confirmLabel="Delete Conversation"
        loading={deletingConv}
        onConfirm={confirmDeleteConversation}
        onCancel={() => setPendingConvDelete(null)}
      />
    </div>
  );
}
