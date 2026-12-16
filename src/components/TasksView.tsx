import React, { useMemo, useState } from 'react';
import { Bell, CheckCircle2, Circle, Clock, Plus, Search, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type { TaskItem } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

interface TasksViewProps {
  tasks: TaskItem[];
  onRefresh: () => void;
  onError: (msg: string) => void;
}

export const TasksView: React.FC<TasksViewProps> = ({ tasks, onRefresh, onError }) => {
  const [filter, setFilter] = useState<'all' | 'active' | 'completed'>('active');
  const [search, setSearch] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [dueAt, setDueAt] = useState('');
  const [reminderAt, setReminderAt] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [pendingDelete, setPendingDelete] = useState<TaskItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(
    typeof Notification !== 'undefined' ? Notification.permission : 'default'
  );

  const requestNotifications = async () => {
    if (typeof Notification === 'undefined') {
      onError('Browser notifications are not supported on this device.');
      return;
    }
    const perm = await Notification.requestPermission();
    setNotifPermission(perm);
  };

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      const statusOk =
        filter === 'all' ||
        (filter === 'active' && t.status !== 'completed') ||
        (filter === 'completed' && t.status === 'completed');
      const qOk =
        !q || t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q);
      return statusOk && qOk;
    });
  }, [tasks, filter, search]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSubmitting(true);
    try {
      await api.createTask({
        title: title.trim(),
        description: description.trim(),
        priority,
        due_at: dueAt ? new Date(dueAt).toISOString() : null,
        reminder_at: reminderAt ? new Date(reminderAt).toISOString() : null,
      });
      setTitle('');
      setDescription('');
      setPriority('medium');
      setDueAt('');
      setReminderAt('');
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create task.');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleStatus = async (task: TaskItem) => {
    const next = task.status === 'completed' ? 'pending' : 'completed';
    try {
      await api.updateTask(task.id, { status: next });
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update task.');
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.deleteTask(pendingDelete.id);
      setPendingDelete(null);
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to delete task.');
    } finally {
      setDeleting(false);
    }
  };

  const activeCount = tasks.filter((t) => t.status !== 'completed').length;
  const completedCount = tasks.filter((t) => t.status === 'completed').length;

  return (
    <div className="h-full overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-slate-100">Tasks & Reminders</h1>
            <p className="mt-1 text-sm text-slate-400">
              {activeCount} active · {completedCount} completed
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {notifPermission !== 'granted' && (
              <button
                type="button"
                onClick={requestNotifications}
                className="min-h-[40px] inline-flex items-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3.5 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20"
              >
                <Bell className="h-3.5 w-3.5" />
                <span>Enable Desktop/Mobile Alerts</span>
              </button>
            )}

            <div className="flex items-center rounded-xl border border-slate-800 bg-[#0A111F] p-1">
              {(['active', 'completed', 'all'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  className={`min-h-[36px] px-3 py-1 text-xs font-medium rounded-lg capitalize transition-colors ${
                    filter === tab
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/30'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Add Task Panel */}
          <form
            onSubmit={handleCreate}
            className="lg:col-span-4 rounded-2xl border border-slate-800 bg-[#0A111F] p-5 space-y-4 h-fit"
          >
            <h2 className="text-base font-semibold text-slate-100">Add Task or Reminder</h2>

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1.5">Task Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Review quarterly budget, Call supplier..."
                className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100 focus:border-cyan-500/50 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1.5">Notes (Optional)</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Additional context..."
                className="w-full rounded-xl border border-slate-800 bg-[#050911] p-3 text-sm text-slate-100 focus:border-cyan-500/50 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1.5">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as 'low' | 'medium' | 'high')}
                className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3.5 text-sm text-slate-100 focus:border-cyan-500/50 focus:outline-none"
              >
                <option value="low">Low Priority</option>
                <option value="medium">Medium Priority</option>
                <option value="high">High Priority</option>
              </select>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Due Date & Time</label>
                <input
                  type="datetime-local"
                  value={dueAt}
                  onChange={(e) => setDueAt(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3 text-sm text-slate-100 focus:border-cyan-500/50 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Reminder Alert</label>
                <input
                  type="datetime-local"
                  value={reminderAt}
                  onChange={(e) => setReminderAt(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#050911] px-3 text-sm text-slate-100 focus:border-cyan-500/50 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-2 text-sm font-semibold text-slate-950 hover:from-cyan-400 hover:to-blue-500 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              <span>Add Task</span>
            </button>
          </form>

          {/* Task List */}
          <div className="lg:col-span-8 space-y-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter tasks..."
                className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-[#0A111F] pl-10 pr-4 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500/50 focus:outline-none"
              />
            </div>

            {filteredTasks.length === 0 ? (
              <div className="rounded-2xl border border-slate-800 bg-[#0A111F] p-8 text-center">
                <CheckCircle2 className="mx-auto h-8 w-8 text-slate-600" />
                <p className="mt-3 text-sm text-slate-400">
                  No matching tasks. Add a task above or ask Anthony to create a reminder in chat.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredTasks.map((task) => {
                  const isDone = task.status === 'completed';
                  const isOverdue =
                    !isDone && task.due_at && new Date(task.due_at).getTime() < Date.now();
                  return (
                    <div
                      key={task.id}
                      className="flex items-start justify-between gap-4 rounded-2xl border border-slate-800 bg-[#0A111F] p-4"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={() => toggleStatus(task)}
                          aria-label={isDone ? 'Mark pending' : 'Mark completed'}
                          className="mt-0.5 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-cyan-400 hover:bg-slate-800/80"
                        >
                          {isDone ? (
                            <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                          ) : (
                            <Circle className="h-5 w-5 text-slate-500 hover:text-cyan-300" />
                          )}
                        </button>

                        <div className="min-w-0">
                          <h3
                            className={`text-sm font-semibold ${
                              isDone ? 'line-through text-slate-500' : 'text-slate-100'
                            }`}
                          >
                            {task.title}
                          </h3>
                          {task.description && (
                            <p className="mt-1 text-sm text-slate-400">{task.description}</p>
                          )}
                          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={
                                task.priority === 'high'
                                  ? 'text-amber-300 font-medium'
                                  : task.priority === 'medium'
                                    ? 'text-cyan-300'
                                    : 'text-slate-400'
                              }
                            >
                              {task.priority.charAt(0).toUpperCase() + task.priority.slice(1)} priority
                            </span>
                            {task.due_at && (
                              <>
                                <span aria-hidden="true" className="text-slate-600">·</span>
                                <span
                                  className={`inline-flex items-center gap-1 font-mono-data ${
                                    isOverdue ? 'text-red-400' : 'text-slate-400'
                                  }`}
                                >
                                  <Clock className="h-3 w-3" />
                                  Due {new Date(task.due_at).toLocaleString()}
                                </span>
                              </>
                            )}
                            {task.reminder_at && (
                              <>
                                <span aria-hidden="true" className="text-slate-600">·</span>
                                <span className="inline-flex items-center gap-1 font-mono-data text-cyan-300/90">
                                  <Bell className="h-3 w-3" />
                                  {new Date(task.reminder_at).toLocaleString()}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setPendingDelete(task)}
                        aria-label={`Delete task ${task.title}`}
                        className="min-h-[40px] min-w-[40px] shrink-0 flex items-center justify-center rounded-lg text-slate-400 hover:bg-red-500/10 hover:text-red-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete task?"
        description={`Are you sure you want to delete "${pendingDelete?.title}"?`}
        confirmLabel="Delete Task"
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
};
