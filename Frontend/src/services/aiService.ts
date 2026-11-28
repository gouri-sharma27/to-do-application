import { apiClient } from '../lib/api';

const USE_MOCK = import.meta.env.VITE_USE_MOCK_API !== 'false';

export type Strategy = 'deadline' | 'deep_work' | 'quick_wins';

export interface PlanBlock {
    start: string; // "14:00"
    end: string; // "16:00"
    durationMinutes: number;
    taskId: string | null;
    title: string;
    priority: 'low' | 'medium' | 'high' | null;
    dueDate: string; // YYYY-MM-DD or ""
    rank: number | null;
    note: string;
    isBreak: boolean;
    nextDay: boolean;
}

export interface SkippedTask {
    taskId: string;
    title: string;
    priority: 'low' | 'medium' | 'high';
    dueDate: string;
    reason: string;
}

export interface DailyPlan {
    tip: string;
    plan: PlanBlock[];
    skipped: SkippedTask[];
    totalScheduledMinutes: number;
    provider: string;
    model: string;
    latencyMs: number;
    tokens: number | null;
    startTime: string;
    endTime: string;
    strategy: Strategy;
    crossesMidnight: boolean;
}

export const aiService = {
    async getDailyPlan(startTime: string, availableMinutes: number, strategy: Strategy): Promise<DailyPlan> {
        if (USE_MOCK) {
            throw new Error(
                'The AI planner needs the real backend. Set VITE_USE_MOCK_API=false in Frontend/.env and restart npm run dev.'
            );
        }
        // The AI call can take longer than the default 10 second timeout.
        const response = await apiClient.post<DailyPlan>(
            '/ai/daily-plan',
            { startTime, availableMinutes, strategy },
            { timeout: 45000 }
        );
        return response.data;
    },
};