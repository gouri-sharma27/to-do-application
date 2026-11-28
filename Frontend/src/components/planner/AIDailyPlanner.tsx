import React, { useState } from 'react';
import { format, isToday, isTomorrow, parseISO } from 'date-fns';
import { toast } from 'sonner';
import {
    Sparkles,
    Clock,
    Hourglass,
    CalendarClock,
    Flame,
    Zap,
    Coffee,
    Check,
    Layers,
    AlertCircle,
    Timer,
} from 'lucide-react';
import { useTasks, useToggleTaskStatus } from '../../hooks/useTasks';
import { aiService, DailyPlan, Strategy } from '../../services/aiService';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Card } from '../ui/Card';
import { cn } from '../../lib/utils';

const STRATEGIES: { id: Strategy; label: string; hint: string; icon: React.ReactNode }[] = [
    { id: 'deadline', label: 'Deadline First', hint: 'Overdue & earliest due first', icon: <CalendarClock className="w-4 h-4" /> },
    { id: 'deep_work', label: 'Deep Work First', hint: 'Front-load high-priority work', icon: <Flame className="w-4 h-4" /> },
    { id: 'quick_wins', label: 'Quick Wins First', hint: 'Build momentum with short tasks', icon: <Zap className="w-4 h-4" /> },
];

const pad = (n: number) => String(n).padStart(2, '0');

function nowRoundedUp(): string {
    const d = new Date();
    let total = d.getHours() * 60 + d.getMinutes();
    total = Math.min(Math.ceil(total / 5) * 5, 23 * 60 + 45);
    return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

function dueText(dueDate: string): string {
    if (!dueDate) return '';
    const d = parseISO(dueDate);
    if (isToday(d)) return 'Today';
    if (isTomorrow(d)) return 'Tomorrow';
    return format(d, 'EEE, MMM d');
}

const priorityVariant = { high: 'danger', medium: 'warning', low: 'success' } as const;

export const AIDailyPlanner: React.FC = () => {
    const [startTime, setStartTime] = useState(nowRoundedUp);
    const [hours, setHours] = useState(4);
    const [minutes, setMinutes] = useState(0);
    const [strategy, setStrategy] = useState<Strategy>('deadline');
    const [plan, setPlan] = useState<DailyPlan | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [doneIds, setDoneIds] = useState<Set<string>>(new Set());

    const { data: allTasks = [] } = useTasks();
    const toggleMutation = useToggleTaskStatus();
    const pendingCount = allTasks.filter((t) => t.status !== 'completed').length;
    const totalFree = hours * 60 + minutes;

    const setFree = (h: number) => {
        setHours(h);
        setMinutes(0);
    };

    const handleGenerate = async () => {
        setError('');
        if (!startTime) {
            setError('Pick a start time.');
            return;
        }
        if (totalFree < 15 || totalFree > 960) {
            setError('Available free time must be between 15 minutes and 16 hours.');
            return;
        }
        setLoading(true);
        try {
            setPlan(await aiService.getDailyPlan(startTime, totalFree, strategy));
            setDoneIds(new Set());
        } catch (e) {
            setPlan(null);
            setError(e instanceof Error ? e.message : 'Could not generate a plan.');
        } finally {
            setLoading(false);
        }
    };

    const markDone = async (taskId: string) => {
        try {
            await toggleMutation.mutateAsync(taskId);
            setDoneIds((prev) => new Set(prev).add(taskId));
            toast.success('Task marked as completed! 🎉');
        } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Failed to update task');
        }
    };

    const quickBtn = (active: boolean) =>
        cn(
            'px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition-colors',
            active ? 'bg-indigo-100 text-indigo-700' : 'text-slate-500 hover:bg-slate-100'
        );

    const inputBox =
        'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20';

    return (
        <div className="space-y-5">
            {/* Planner controls */}
            <Card className="p-5">
                <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center">
                            <Sparkles className="w-5 h-5" />
                        </div>
                        <div>
                            <h2 className="text-base font-bold text-slate-900">AI Daily Planner</h2>
                            <p className="text-xs text-slate-500">
                                Time-block your {pendingCount} open {pendingCount === 1 ? 'task' : 'tasks'} into your available hours
                            </p>
                        </div>
                    </div>
                    <Button onClick={handleGenerate} isLoading={loading} disabled={pendingCount === 0} leftIcon={<Sparkles className="w-4 h-4" />}>
                        {loading ? 'Generating Plan...' : 'Generate Schedule'}
                    </Button>
                </div>

                <div className="mt-5 grid grid-cols-1 lg:grid-cols-3 gap-5">
                    {/* Start time */}
                    <div>
                        <div className="flex items-center justify-between mb-1.5">
                            <label className="text-xs font-semibold text-slate-700">Start Time</label>
                            <div className="flex gap-1">
                                <button type="button" className={quickBtn(false)} onClick={() => setStartTime(nowRoundedUp())}>
                                    Now
                                </button>
                                <button type="button" className={quickBtn(startTime === '09:00')} onClick={() => setStartTime('09:00')}>
                                    9am
                                </button>
                            </div>
                        </div>
                        <div className="relative">
                            <Clock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className={cn(inputBox, 'pl-9')} />
                        </div>
                    </div>

                    {/* Available free time */}
                    <div>
                        <div className="flex items-center justify-between mb-1.5">
                            <label className="text-xs font-semibold text-slate-700">Available Free Time ({totalFree} min)</label>
                            <div className="flex gap-1">
                                {[2, 4, 6].map((h) => (
                                    <button key={h} type="button" className={quickBtn(totalFree === h * 60)} onClick={() => setFree(h)}>
                                        {h}h
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className="flex gap-2">
                            <div className="relative flex-1">
                                <Hourglass className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                    type="text"
                                    inputMode="numeric"
                                    value={String(hours)}
                                    onChange={(e) => setHours(Math.min(16, Number(e.target.value.replace(/\D/g, '')) || 0))}
                                    className={cn(inputBox, 'pl-9 pr-10')}
                                />
                                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">hrs</span>
                            </div>
                            <div className="relative flex-1">
                                <input
                                    type="text"
                                    inputMode="numeric"
                                    value={String(minutes)}
                                    onChange={(e) => setMinutes(Math.min(59, Number(e.target.value.replace(/\D/g, '')) || 0))}
                                    className={cn(inputBox, 'pr-10')}
                                />
                                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">min</span>
                            </div>
                        </div>
                    </div>

                    {/* Strategy */}
                    <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">Scheduling Strategy</label>
                        <div className="grid grid-cols-3 gap-2">
                            {STRATEGIES.map((s) => (
                                <button
                                    key={s.id}
                                    type="button"
                                    onClick={() => setStrategy(s.id)}
                                    className={cn(
                                        'text-left rounded-lg border p-2 transition-colors cursor-pointer',
                                        strategy === s.id
                                            ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                                    )}
                                >
                                    <div className="flex items-center gap-1 text-[11px] font-bold leading-tight">
                                        {s.icon}
                                        <span>{s.label}</span>
                                    </div>
                                    <p className="text-[10px] mt-1 text-slate-500 leading-snug">{s.hint}</p>
                                </button>
                            ))}
                        </div>
                    </div>
                </div>

                {pendingCount === 0 && <p className="text-xs text-amber-700 mt-3">You have no open tasks. Add a task first.</p>}
                {error && (
                    <div className="mt-3 flex items-start gap-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-3">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{error}</span>
                    </div>
                )}
            </Card>

            {plan && (
                <>
                    {/* AI info bar */}
                    <Card className="p-4 bg-indigo-50/40">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <Badge variant="primary" className="uppercase font-bold">
                                    {plan.provider}
                                </Badge>
                                <Badge variant="slate">{plan.model}</Badge>
                                <span className="text-xs text-slate-500">
                                    Window {plan.startTime} - {plan.endTime}{plan.crossesMidnight ? ' (next day)' : ''}
                                </span>
                                <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                                    <Timer className="w-3.5 h-3.5" />
                                    {plan.latencyMs} ms
                                </span>
                            </div>
                            <p className="text-xs text-slate-600">
                                Total Scheduled: <span className="font-bold text-slate-900">{plan.totalScheduledMinutes} min</span>
                                {plan.tokens ? <span className="text-slate-400"> ({plan.tokens} tokens)</span> : null}
                            </p>
                        </div>
                        {plan.tip && (
                            <p className="text-xs text-slate-700 mt-2">
                                <span className="font-bold text-indigo-600">AI Tip: </span>
                                {plan.tip}
                            </p>
                        )}
                    </Card>

                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
                        {/* Time-blocked schedule */}
                        <Card className="p-5 lg:col-span-2">
                            <div className="flex items-center justify-between mb-4">
                                <h3 className="text-sm font-bold text-slate-900">Time-Blocked Schedule</h3>
                                <span className="text-xs text-slate-400">{plan.plan.length} blocks</span>
                            </div>
                            <ol className="relative space-y-3 border-l-2 border-slate-100 ml-2 pl-5">
                                {plan.plan.map((b, i) => {
                                    const done = !!b.taskId && doneIds.has(b.taskId);
                                    return (
                                        <li key={`${b.start}-${i}`} className="relative">
                                            <span
                                                className={cn(
                                                    'absolute -left-[27px] top-4 w-3 h-3 rounded-full ring-4 ring-white',
                                                    b.isBreak ? 'bg-emerald-500' : done ? 'bg-slate-300' : 'bg-indigo-500'
                                                )}
                                            />
                                            <div
                                                className={cn(
                                                    'rounded-lg border p-3 flex items-start justify-between gap-3',
                                                    b.isBreak ? 'bg-emerald-50/70 border-emerald-200/70' : 'bg-white border-slate-200',
                                                    done && 'opacity-60'
                                                )}
                                            >
                                                <div className="min-w-0">
                                                    <div className="flex flex-wrap items-center gap-2 text-xs">
                                                        <span className={cn('font-bold', b.isBreak ? 'text-emerald-700' : 'text-indigo-600')}>
                                                            {b.start} - {b.end}
                                                        </span>
                                                        {b.nextDay && <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 rounded px-1.5 py-0.5">next day</span>}
                                                        <span className="text-slate-400">({b.durationMinutes} min)</span>
                                                        {b.rank && <Badge size="sm" variant="slate">#{b.rank}</Badge>}
                                                        {b.priority && (
                                                            <Badge size="sm" variant={priorityVariant[b.priority]}>
                                                                {b.priority}
                                                            </Badge>
                                                        )}
                                                        {b.dueDate && <span className="text-slate-500">Due: {dueText(b.dueDate)}</span>}
                                                    </div>
                                                    <p className={cn('text-sm font-semibold mt-1 flex items-center gap-1.5', done && 'line-through')}>
                                                        {b.isBreak && <Coffee className="w-4 h-4 text-emerald-600" />}
                                                        {b.title}
                                                    </p>
                                                    {b.note && <p className="text-xs text-slate-500 mt-0.5">{b.note}</p>}
                                                </div>
                                                {b.taskId && (
                                                    <Button
                                                        size="sm"
                                                        variant="secondary"
                                                        disabled={done || toggleMutation.isPending}
                                                        onClick={() => markDone(b.taskId as string)}
                                                        leftIcon={<Check className="w-3.5 h-3.5" />}
                                                    >
                                                        {done ? 'Done' : 'Mark Done'}
                                                    </Button>
                                                )}
                                            </div>
                                        </li>
                                    );
                                })}
                            </ol>
                        </Card>

                        {/* Deferred */}
                        <Card className="p-5">
                            <div className="flex items-center justify-between mb-4">
                                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                                    <Layers className="w-4 h-4 text-slate-500" />
                                    Deferred Tasks
                                </h3>
                                <span className="text-xs text-slate-400">{plan.skipped.length}</span>
                            </div>
                            {plan.skipped.length === 0 ? (
                                <p className="text-xs text-slate-500">Everything fits in your free hours. Nothing deferred.</p>
                            ) : (
                                <ul className="space-y-2">
                                    {plan.skipped.map((s) => (
                                        <li key={s.taskId} className="rounded-lg border border-slate-200 p-3">
                                            <div className="flex items-center justify-between gap-2">
                                                <p className="text-sm font-semibold text-slate-900">{s.title}</p>
                                                <span className="text-[11px] text-slate-500 shrink-0">{dueText(s.dueDate)}</span>
                                            </div>
                                            <p className="text-xs text-slate-500 mt-0.5">{s.reason}</p>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </Card>
                    </div>
                </>
            )}
        </div>
    );
};