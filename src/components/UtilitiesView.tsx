import React, { useEffect, useState } from 'react';
import { Calculator, Clock, Delete, Play, RotateCcw, Square, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type { CalcHistoryItem } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

interface UtilitiesViewProps {
  timezone: string;
  history: CalcHistoryItem[];
  onRefreshHistory: () => void;
  onError: (msg: string) => void;
}

const KEYPAD = [
  ['(', ')', 'sqrt(', '^'],
  ['7', '8', '9', '/'],
  ['4', '5', '6', '*'],
  ['1', '2', '3', '-'],
  ['0', '.', '%', '+'],
];

const SCI_KEYS = ['sin(', 'cos(', 'tan(', 'log(', 'ln(', 'pi', 'e'];

const WORLD_ZONES = [
  { label: 'Manila', tz: 'Asia/Manila' },
  { label: 'UTC', tz: 'UTC' },
  { label: 'San Francisco', tz: 'America/Los_Angeles' },
  { label: 'Tokyo', tz: 'Asia/Tokyo' },
];

export const UtilitiesView: React.FC<UtilitiesViewProps> = ({
  timezone,
  history,
  onRefreshHistory,
  onError,
}) => {
  const [expression, setExpression] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  // Clock & Timer
  const [now, setNow] = useState(() => new Date());
  const [timerMinutes, setTimerMinutes] = useState(5);
  const [remainingSec, setRemainingSec] = useState(300);
  const [timerRunning, setTimerRunning] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!timerRunning) return;
    const id = setInterval(() => {
      setRemainingSec((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            new Notification('ANTHONY Timer Complete', {
              body: `${timerMinutes}-minute countdown finished.`,
            });
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [timerRunning, timerMinutes]);

  const handleEvaluate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!expression.trim() || evaluating) return;
    setEvaluating(true);
    try {
      const { item } = await api.evaluateCalc(expression.trim());
      setResult(item.result);
      onRefreshHistory();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Invalid expression.');
    } finally {
      setEvaluating(false);
    }
  };

  const handleClearHistory = async () => {
    setClearing(true);
    try {
      await api.clearCalcHistory();
      setConfirmClearOpen(false);
      onRefreshHistory();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to clear history.');
    } finally {
      setClearing(false);
    }
  };

  const formatTimeInZone = (tz: string) => {
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(now);
    } catch {
      return now.toLocaleTimeString();
    }
  };

  const formatDateInZone = (tz: string) => {
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      }).format(now);
    } catch {
      return now.toDateString();
    }
  };

  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');

  return (
    <div className="h-full overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-slate-100">Calculator & Time Systems</h1>
          <p className="mt-1 text-sm text-slate-400">
            Scientific expression evaluator with persistent SQLite history, world clocks, and timer.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Calculator */}
          <div className="lg:col-span-7 rounded-2xl border border-slate-800 bg-[#0A111F] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-base font-semibold text-slate-100">
                <Calculator className="h-4 w-4 text-cyan-400" />
                <h2>Scientific Calculator</h2>
              </div>
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirmClearOpen(true)}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg px-2.5 text-xs text-slate-400 hover:bg-red-500/10 hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear History</span>
                </button>
              )}
            </div>

            <form onSubmit={handleEvaluate} className="space-y-3">
              <div className="rounded-xl border border-slate-800 bg-[#050911] p-4">
                <input
                  type="text"
                  value={expression}
                  onChange={(e) => setExpression(e.target.value)}
                  placeholder="Enter expression, e.g. (1500 * 1.12) / 6"
                  aria-label="Mathematical expression"
                  className="w-full bg-transparent font-mono-data text-lg text-slate-100 placeholder:text-slate-600 focus:outline-none"
                />
                <div className="mt-2 min-h-[28px] text-right font-mono-data text-2xl font-semibold text-cyan-300">
                  {result !== null ? `= ${result}` : '0'}
                </div>
              </div>

              {/* Scientific function row */}
              <div className="flex flex-wrap gap-1.5">
                {SCI_KEYS.map((fn) => (
                  <button
                    key={fn}
                    type="button"
                    onClick={() => setExpression((prev) => prev + fn)}
                    className="min-h-[38px] rounded-lg border border-slate-800 bg-[#070D19] px-3 font-mono-data text-xs text-cyan-200 hover:border-cyan-500/40"
                  >
                    {fn}
                  </button>
                ))}
              </div>

              {/* Main keypad */}
              <div className="grid grid-cols-4 gap-2">
                {KEYPAD.flat().map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setExpression((prev) => prev + key)}
                    className="min-h-[48px] rounded-xl border border-slate-800 bg-[#070D19] font-mono-data text-base font-medium text-slate-100 hover:border-cyan-500/40 hover:bg-slate-800/60 active:scale-[0.98] transition-all"
                  >
                    {key}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setExpression('');
                    setResult(null);
                  }}
                  className="min-h-[48px] rounded-xl border border-slate-800 bg-[#070D19] text-sm font-medium text-slate-300 hover:bg-slate-800"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => setExpression((prev) => prev.slice(0, -1))}
                  aria-label="Backspace"
                  className="min-h-[48px] flex items-center justify-center rounded-xl border border-slate-800 bg-[#070D19] text-slate-300 hover:bg-slate-800"
                >
                  <Delete className="h-4 w-4" />
                </button>
                <button
                  type="submit"
                  disabled={evaluating || !expression.trim()}
                  className="min-h-[48px] rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 font-mono-data text-lg font-bold text-slate-950 hover:from-cyan-400 hover:to-blue-500 disabled:opacity-40"
                >
                  =
                </button>
              </div>
            </form>

            {/* History */}
            <div className="border-t border-slate-800 pt-4">
              <h3 className="text-xs font-medium text-slate-400 mb-2">Recent Calculations</h3>
              {history.length === 0 ? (
                <p className="text-xs text-slate-500">No saved calculations yet.</p>
              ) : (
                <div className="max-h-48 overflow-y-auto space-y-1.5">
                  {history.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setExpression(item.expression);
                        setResult(item.result);
                      }}
                      className="flex w-full items-center justify-between rounded-lg border border-slate-800/70 bg-[#050911] px-3 py-2 text-left hover:border-cyan-500/40"
                    >
                      <span className="truncate font-mono-data text-xs text-slate-300">
                        {item.expression}
                      </span>
                      <span className="ml-3 shrink-0 font-mono-data text-xs font-semibold text-cyan-300">
                        = {item.result}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Date / Time & Countdown Timer */}
          <div className="lg:col-span-5 space-y-6">
            <div className="rounded-2xl border border-slate-800 bg-[#0A111F] p-5">
              <div className="flex items-center gap-2 text-base font-semibold text-slate-100">
                <Clock className="h-4 w-4 text-cyan-400" />
                <h2>Primary Time ({timezone})</h2>
              </div>
              <div className="mt-4 font-mono-data text-4xl font-semibold tracking-tight text-cyan-300">
                {formatTimeInZone(timezone)}
              </div>
              <p className="mt-1 text-sm text-slate-300">{formatDateInZone(timezone)}</p>

              <div className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-800 pt-4">
                {WORLD_ZONES.map((z) => (
                  <div key={z.tz} className="rounded-xl border border-slate-800/80 bg-[#050911] p-3">
                    <div className="text-xs text-slate-400">{z.label}</div>
                    <div className="mt-1 font-mono-data text-sm font-medium text-slate-100">
                      {formatTimeInZone(z.tz)}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-[#0A111F] p-5 space-y-4">
              <h2 className="text-base font-semibold text-slate-100">Focus Countdown Timer</h2>
              <div className="font-mono-data text-4xl font-semibold text-slate-100 text-center py-2">
                {mm}:{ss}
              </div>

              <div className="flex items-center justify-center gap-2">
                {[5, 15, 25, 45].map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => {
                      setTimerRunning(false);
                      setTimerMinutes(mins);
                      setRemainingSec(mins * 60);
                    }}
                    className={`min-h-[38px] rounded-lg px-3 font-mono-data text-xs font-medium border ${
                      timerMinutes === mins
                        ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-800 bg-[#050911] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {mins}m
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTimerRunning((r) => !r)}
                  className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-sm font-semibold text-slate-950 hover:from-cyan-400 hover:to-blue-500"
                >
                  {timerRunning ? <Square className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  <span>{timerRunning ? 'Pause' : 'Start Timer'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTimerRunning(false);
                    setRemainingSec(timerMinutes * 60);
                  }}
                  aria-label="Reset timer"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-800 bg-[#050911] text-slate-300 hover:bg-slate-800"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmClearOpen}
        title="Clear calculator history?"
        description="This will remove all saved calculation history entries from the database."
        confirmLabel="Clear History"
        loading={clearing}
        onConfirm={handleClearHistory}
        onCancel={() => setConfirmClearOpen(false)}
      />
    </div>
  );
};
