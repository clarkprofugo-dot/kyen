import React, { useMemo, useState } from 'react';
import {
  Brain,
  FileSearch,
  FileText,
  Pin,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api/client';
import type { DocumentRecord, Memory, Note } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

interface NotesMemoryViewProps {
  notes: Note[];
  memories: Memory[];
  documents: DocumentRecord[];
  onRefresh: () => void;
  onError: (msg: string) => void;
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsText(file);
  });
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode file'));
    reader.readAsDataURL(file);
  });
}

export const NotesMemoryView: React.FC<NotesMemoryViewProps> = ({
  notes,
  memories,
  documents,
  onRefresh,
  onError,
}) => {
  const [subTab, setSubTab] = useState<'notes' | 'memory' | 'documents'>('notes');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');

  // Note creation/edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [noteCategory, setNoteCategory] = useState('General');
  const [savingNote, setSavingNote] = useState(false);

  // Memory creation state
  const [memKey, setMemKey] = useState('');
  const [memValue, setMemValue] = useState('');
  const [memCategory, setMemCategory] = useState('Preference');
  const [savingMem, setSavingMem] = useState(false);

  // Document upload & analysis state
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [analysisPrompt, setAnalysisPrompt] = useState('');

  // Confirmation modal state
  const [pendingDelete, setPendingDelete] = useState<{
    type: 'note' | 'memory' | 'document';
    id: string;
    label: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const noteCategories = useMemo(() => {
    const cats = new Set<string>(['All', 'General', 'Work', 'Ideas', 'Meeting']);
    notes.forEach((n) => cats.add(n.category));
    return Array.from(cats);
  }, [notes]);

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notes.filter((n) => {
      const catOk = categoryFilter === 'All' || n.category === categoryFilter;
      const qOk =
        !q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q);
      return catOk && qOk;
    });
  }, [notes, search, categoryFilter]);

  const filteredMemories = useMemo(() => {
    const q = search.trim().toLowerCase();
    return memories.filter(
      (m) =>
        !q ||
        m.key.toLowerCase().includes(q) ||
        m.value.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
    );
  }, [memories, search]);

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return documents.filter(
      (d) =>
        !q ||
        d.name.toLowerCase().includes(q) ||
        (d.analysis_summary || '').toLowerCase().includes(q)
    );
  }, [documents, search]);

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteContent.trim()) return;
    setSavingNote(true);
    try {
      if (editingId) {
        await api.updateNote(editingId, {
          title: noteTitle.trim(),
          content: noteContent.trim(),
          category: noteCategory,
        });
      } else {
        await api.createNote({
          title: noteTitle.trim(),
          content: noteContent.trim(),
          category: noteCategory,
        });
      }
      setEditingId(null);
      setNoteTitle('');
      setNoteContent('');
      setNoteCategory('General');
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save note.');
    } finally {
      setSavingNote(false);
    }
  };

  const handleTogglePin = async (note: Note) => {
    try {
      await api.updateNote(note.id, { pinned: !note.pinned });
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update pin.');
    }
  };

  const handleSaveMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memKey.trim() || !memValue.trim()) return;
    setSavingMem(true);
    try {
      await api.createMemory({
        key: memKey.trim(),
        value: memValue.trim(),
        category: memCategory,
      });
      setMemKey('');
      setMemValue('');
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save memory.');
    } finally {
      setSavingMem(false);
    }
  };

  const handleDocUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingDoc(true);
    try {
      const isText =
        file.type.startsWith('text/') ||
        /\.(txt|md|csv|json|ts|tsx|js|py|log|xml|yaml|yml)$/i.test(file.name);
      const textContent = isText ? await readFileAsText(file) : null;
      const base64Data = isText ? null : await readFileAsBase64(file);

      await api.uploadDocument({
        name: file.name,
        mimeType: file.type || (isText ? 'text/plain' : 'application/octet-stream'),
        size: file.size,
        textContent,
        base64Data,
        autoAnalyze: true,
        prompt: analysisPrompt.trim() || undefined,
      });
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Document upload and analysis failed.');
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleReanalyze = async (docId: string) => {
    setAnalyzingId(docId);
    try {
      await api.analyzeDocument(docId, analysisPrompt.trim() || undefined);
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to analyze document.');
    } finally {
      setAnalyzingId(null);
    }
  };

  const executeDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      if (pendingDelete.type === 'note') await api.deleteNote(pendingDelete.id);
      if (pendingDelete.type === 'memory') await api.deleteMemory(pendingDelete.id);
      if (pendingDelete.type === 'document') await api.deleteDocument(pendingDelete.id);
      setPendingDelete(null);
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Delete operation failed.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-slate-100">Notes, Memory & Documents</h1>
            <p className="mt-1 text-sm text-slate-400">
              Persistent SQLite knowledge base used by Anthony across every conversation.
            </p>
          </div>

          {/* Segmented Sub-Tabs */}
          <div className="flex items-center rounded-xl border border-slate-800 bg-[#0A111F] p-1">
            {(
              [
                { id: 'notes', label: `Notes (${notes.length})` },
                { id: 'memory', label: `Memory (${memories.length})` },
                { id: 'documents', label: `Documents (${documents.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`min-h-[40px] px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  subTab === tab.id
                    ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/30'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Search Bar */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${subTab}...`}
            className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#0A111F] pl-10 pr-4 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500/50 focus:outline-none"
          />
        </div>

        {/* NOTES TAB */}
        {subTab === 'notes' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <form
              onSubmit={handleSaveNote}
              className="lg:col-span-4 rounded-2xl border border-slate-800 bg-[#0A111F] p-5 space-y-4 h-fit"
            >
              <h2 className="text-base font-semibold text-slate-100">
                {editingId ? 'Edit Note' : 'Create Note'}
              </h2>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Title</label>
                <input
                  type="text"
                  required
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="Meeting takeaways, project plan..."
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100 focus:border-cyan-500/50 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Category</label>
                <select
                  value={noteCategory}
                  onChange={(e) => setNoteCategory(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100 focus:border-cyan-500/50 focus:outline-none"
                >
                  <option value="General">General</option>
                  <option value="Work">Work</option>
                  <option value="Ideas">Ideas</option>
                  <option value="Meeting">Meeting</option>
                  <option value="Personal">Personal</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Content</label>
                <textarea
                  rows={5}
                  required
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  placeholder="Write your note..."
                  className="w-full rounded-xl border border-slate-800 bg-[#050911] p-3.5 text-sm text-slate-100 focus:border-cyan-500/50 focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={savingNote}
                  className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-2 text-sm font-semibold text-slate-950 hover:from-cyan-400 hover:to-blue-500 transition-colors disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  <span>{editingId ? 'Save Changes' : 'Save Note'}</span>
                </button>
                {editingId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(null);
                      setNoteTitle('');
                      setNoteContent('');
                    }}
                    className="min-h-[44px] rounded-xl border border-slate-700 px-4 text-sm text-slate-300 hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>

            <div className="lg:col-span-8 space-y-4">
              <div className="flex flex-wrap gap-1.5">
                {noteCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`min-h-[36px] rounded-lg px-3 py-1 text-xs font-medium transition-colors ${
                      categoryFilter === cat
                        ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/30'
                        : 'border border-slate-800 bg-[#0A111F] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {filteredNotes.length === 0 ? (
                <div className="rounded-2xl border border-slate-800 bg-[#0A111F] p-8 text-center">
                  <FileText className="mx-auto h-8 w-8 text-slate-600" />
                  <p className="mt-3 text-sm text-slate-400">
                    No notes found. Create a note or ask Anthony in chat to save one for you.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {filteredNotes.map((note) => (
                    <div
                      key={note.id}
                      className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-[#0A111F] p-5"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-base font-semibold text-slate-100">{note.title}</h3>
                          <button
                            type="button"
                            onClick={() => handleTogglePin(note)}
                            aria-label={note.pinned ? 'Unpin note' : 'Pin note'}
                            className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg transition-colors ${
                              note.pinned
                                ? 'text-cyan-300 bg-cyan-500/15'
                                : 'text-slate-500 hover:text-slate-300'
                            }`}
                          >
                            <Pin className="h-4 w-4" />
                          </button>
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-xs text-slate-400">
                          <span>{note.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-data">
                            {new Date(note.updated_at).toLocaleDateString()}
                          </span>
                        </div>
                        <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-slate-300">
                          {note.content}
                        </p>
                      </div>

                      <div className="mt-4 flex items-center justify-end gap-2 border-t border-slate-800/80 pt-3">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(note.id);
                            setNoteTitle(note.title);
                            setNoteContent(note.content);
                            setNoteCategory(note.category);
                          }}
                          className="min-h-[36px] rounded-lg px-3 text-xs font-medium text-cyan-300 hover:bg-cyan-500/10"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingDelete({ type: 'note', id: note.id, label: note.title })
                          }
                          aria-label={`Delete ${note.title}`}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-red-500/10 hover:text-red-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* LONG-TERM MEMORY TAB */}
        {subTab === 'memory' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <form
              onSubmit={handleSaveMemory}
              className="lg:col-span-4 rounded-2xl border border-slate-800 bg-[#0A111F] p-5 space-y-4 h-fit"
            >
              <h2 className="text-base font-semibold text-slate-100">Add Persistent Memory</h2>
              <p className="text-xs text-slate-400">
                Facts stored here are injected into Anthony’s long-term context across every session.
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Memory Key</label>
                <input
                  type="text"
                  required
                  value={memKey}
                  onChange={(e) => setMemKey(e.target.value)}
                  placeholder="e.g. Preferred language, Primary workspace"
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100 focus:border-cyan-500/50 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Category</label>
                <select
                  value={memCategory}
                  onChange={(e) => setMemCategory(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100 focus:border-cyan-500/50 focus:outline-none"
                >
                  <option value="Preference">Preference</option>
                  <option value="Personal">Personal</option>
                  <option value="Work">Work</option>
                  <option value="Project">Project</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Details</label>
                <textarea
                  rows={3}
                  required
                  value={memValue}
                  onChange={(e) => setMemValue(e.target.value)}
                  placeholder="What should Anthony remember?"
                  className="w-full rounded-xl border border-slate-800 bg-[#050911] p-3.5 text-sm text-slate-100 focus:border-cyan-500/50 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={savingMem}
                className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-2 text-sm font-semibold text-slate-950 hover:from-cyan-400 hover:to-blue-500 disabled:opacity-50"
              >
                <Brain className="h-4 w-4" />
                <span>Store Memory</span>
              </button>
            </form>

            <div className="lg:col-span-8 space-y-3">
              {filteredMemories.length === 0 ? (
                <div className="rounded-2xl border border-slate-800 bg-[#0A111F] p-8 text-center">
                  <Brain className="mx-auto h-8 w-8 text-slate-600" />
                  <p className="mt-3 text-sm text-slate-400">
                    No memories recorded yet. Tell Anthony to remember something in chat or add one here.
                  </p>
                </div>
              ) : (
                filteredMemories.map((mem) => (
                  <div
                    key={mem.id}
                    className="flex items-start justify-between gap-4 rounded-2xl border border-slate-800 bg-[#0A111F] p-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs text-slate-400">
                        <span className="font-medium text-cyan-300">{mem.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-data">
                          {new Date(mem.updated_at).toLocaleDateString()}
                        </span>
                      </div>
                      <h3 className="mt-1 text-sm font-semibold text-slate-100">{mem.key}</h3>
                      <p className="mt-1 text-sm text-slate-300">{mem.value}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingDelete({ type: 'memory', id: mem.id, label: mem.key })
                      }
                      aria-label={`Delete memory ${mem.key}`}
                      className="min-h-[40px] min-w-[40px] shrink-0 flex items-center justify-center rounded-lg text-slate-400 hover:bg-red-500/10 hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* DOCUMENTS & ANALYSIS TAB */}
        {subTab === 'documents' && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-slate-800 bg-[#0A111F] p-5">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <label className="block text-xs font-medium text-slate-400 mb-1.5">
                    Custom Analysis Instruction (Optional)
                  </label>
                  <input
                    type="text"
                    value={analysisPrompt}
                    onChange={(e) => setAnalysisPrompt(e.target.value)}
                    placeholder="e.g. Extract action items, risks, and key metrics..."
                    className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100 focus:border-cyan-500/50 focus:outline-none"
                  />
                </div>
                <label className="min-h-[44px] cursor-pointer inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:from-cyan-400 hover:to-blue-500 transition-colors whitespace-nowrap">
                  <Upload className="h-4 w-4" />
                  <span>{uploadingDoc ? 'Uploading & Analyzing...' : 'Upload & Analyze File'}</span>
                  <input
                    type="file"
                    accept=".txt,.md,.csv,.json,.pdf,.png,.jpg,.jpeg,.webp,.log"
                    onChange={handleDocUpload}
                    disabled={uploadingDoc}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {filteredDocs.length === 0 ? (
              <div className="rounded-2xl border border-slate-800 bg-[#0A111F] p-8 text-center">
                <FileSearch className="mx-auto h-8 w-8 text-slate-600" />
                <p className="mt-3 text-sm text-slate-400">
                  No documents uploaded yet. Upload a PDF, image, CSV, or text file for AI analysis.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {filteredDocs.map((doc) => (
                  <div
                    key={doc.id}
                    className="rounded-2xl border border-slate-800 bg-[#0A111F] p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="text-base font-semibold text-slate-100">{doc.name}</h3>
                        <div className="mt-1 flex items-center gap-2 text-xs text-slate-400">
                          <span>{doc.mime_type}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-data">
                            {(doc.size / 1024).toFixed(1)} KB
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-data">
                            {new Date(doc.created_at).toLocaleString()}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleReanalyze(doc.id)}
                          disabled={analyzingId === doc.id}
                          className="min-h-[40px] rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3.5 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50"
                        >
                          {analyzingId === doc.id ? 'Analyzing...' : 'Run AI Analysis'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingDelete({ type: 'document', id: doc.id, label: doc.name })
                          }
                          aria-label={`Delete ${doc.name}`}
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-red-500/10 hover:text-red-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {doc.analysis_summary && (
                      <div className="mt-4 rounded-xl border border-slate-800/80 bg-[#050911] p-4 text-sm leading-relaxed text-slate-300 whitespace-pre-wrap">
                        {doc.analysis_summary}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={`Delete ${pendingDelete?.type || 'item'}?`}
        description={`Are you sure you want to permanently delete "${pendingDelete?.label}"? This action cannot be undone.`}
        confirmLabel="Delete"
        loading={deleting}
        onConfirm={executeDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
};
