import {
  AnalysisSyncEvent,
  AnalysisSyncEventType,
  RealtimeAnalysisSyncState,
} from '../types/domain';
import { getApiAuthHeaders } from '../lib/apiClient';

const QUEUE_STORAGE_KEY = 'paanagam_pos_analysis_event_queue';
const STATE_STORAGE_KEY = 'paanagam_pos_analysis_sync_state';

class RealtimeAnalysisSyncService {
  private queue: AnalysisSyncEvent[] = [];
  private state: RealtimeAnalysisSyncState;
  private listeners: Set<(state: RealtimeAnalysisSyncState) => void> = new Set();
  private retryTimeout: any = null;
  private backoffMs: number = 2000;
  private maxBackoffMs: number = 60000;

  constructor() {
    this.queue = this.loadQueue();
    this.state = this.loadState();
    this.state.pendingQueueLength = this.queue.length;

    // Listen to online & offline connectivity transitions
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        console.log('[RealtimeSyncService] Network online - triggering queue retry');
        if (this.queue.length === 0) {
          this.state.status = 'CONNECTED';
          this.state.lastError = undefined;
          this.saveState();
        } else {
          this.retryFailedEvents();
        }
      });
      window.addEventListener('offline', () => {
        this.state.status = 'DISCONNECTED';
        this.state.lastError = 'Browser offline — events will queue locally until online.';
        this.saveState();
      });
    }
  }

  private loadQueue(): AnalysisSyncEvent[] {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      }
    } catch {
      // Ignore
    }
    return [];
  }

  private saveQueue(): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(this.queue));
      }
    } catch {
      // Ignore
    }
  }

  private loadState(): RealtimeAnalysisSyncState {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(STATE_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            return {
              status: parsed.status || 'CONNECTED',
              lastBusinessUpdateAt: parsed.lastBusinessUpdateAt || null,
              lastSuccessfulTransferAt: parsed.lastSuccessfulTransferAt || null,
              latestAcknowledgedEventId: parsed.latestAcknowledgedEventId || null,
              latestAcknowledgedEventType: parsed.latestAcknowledgedEventType || null,
              failedEventsCount: Number(parsed.failedEventsCount || 0),
              isRetrying: false,
              pendingQueueLength: this.queue.length,
              autoSyncEnabled: true,
              lastError: parsed.lastError || undefined,
            };
          }
        }
      }
    } catch {
      // Ignore
    }
    return {
      status: 'CONNECTED',
      lastBusinessUpdateAt: null,
      lastSuccessfulTransferAt: null,
      latestAcknowledgedEventId: null,
      latestAcknowledgedEventType: null,
      failedEventsCount: 0,
      isRetrying: false,
      pendingQueueLength: this.queue.length,
      autoSyncEnabled: true,
    };
  }

  private saveState(): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(this.state));
      }
    } catch {
      // Ignore
    }
    this.notify();
  }

  public getPendingEvents(): AnalysisSyncEvent[] {
    return [...this.queue];
  }

  public getState(): RealtimeAnalysisSyncState {
    return {
      ...this.state,
      pendingQueueLength: this.queue.length,
      pendingEvents: [...this.queue],
    };
  }

  public getQueueLength(): number {
    return this.queue.length;
  }

  public subscribe(listener: (state: RealtimeAnalysisSyncState) => void): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const currentState = this.getState();
    this.listeners.forEach((fn) => {
      try {
        fn(currentState);
      } catch {
        // Ignore listener error
      }
    });
  }

  /**
   * Main entry point: Event-driven trigger on committed business data changes.
   * Dispatches immediately if online, persists locally in durable queue on failure.
   * Completely non-blocking to cashier checkout and POS workflows.
   */
  public async dispatchAnalysisEvent(event: AnalysisSyncEvent): Promise<{
    ok: boolean;
    acknowledged: boolean;
    eventId: string;
    queued: boolean;
    error?: string;
  }> {
    const now = new Date().toISOString();
    this.state.lastBusinessUpdateAt = now;

    // Deduplicate in queue by idempotencyKey
    const existingIdx = this.queue.findIndex((e) => e.idempotencyKey === event.idempotencyKey);
    if (existingIdx >= 0) {
      this.queue[existingIdx] = event;
    } else {
      this.queue.push(event);
    }
    this.state.pendingQueueLength = this.queue.length;
    this.saveQueue();
    this.saveState();

    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeoutId = controller ? setTimeout(() => controller.abort(), 4000) : null;

      const resp = await fetch('/api/intelligence/events/dispatch', {
        method: 'POST',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/json',
          'X-Paanagam-Source': 'paanagam-pos',
        }),
        body: JSON.stringify(event),
        signal: controller?.signal,
      });

      if (timeoutId) clearTimeout(timeoutId);

      if (resp.ok) {
        const data = await resp.json();
        // Remove from queue
        this.queue = this.queue.filter((e) => e.eventId !== event.eventId && e.idempotencyKey !== event.idempotencyKey);
        this.saveQueue();

        this.state.status = 'CONNECTED';
        this.state.lastSuccessfulTransferAt = new Date().toISOString();
        this.state.latestAcknowledgedEventId = event.eventId;
        this.state.latestAcknowledgedEventType = event.eventType;
        this.state.failedEventsCount = Math.max(0, this.queue.length);
        this.state.pendingQueueLength = this.queue.length;
        this.state.lastError = undefined;
        this.backoffMs = 2000;
        this.saveState();

        return {
          ok: true,
          acknowledged: true,
          eventId: event.eventId,
          queued: false,
        };
      } else {
        const errText = `Server responded with ${resp.status}`;
        this.handleDispatchFailure(event, errText);
        return {
          ok: false,
          acknowledged: false,
          eventId: event.eventId,
          queued: true,
          error: errText,
        };
      }
    } catch (err: any) {
      const errText = err?.message || 'Network unreachable';
      this.handleDispatchFailure(event, errText);
      return {
        ok: false,
        acknowledged: false,
        eventId: event.eventId,
        queued: true,
        error: errText,
      };
    }
  }

  private handleDispatchFailure(event: AnalysisSyncEvent, errText: string): void {
    console.warn(`[RealtimeSyncService] Event ${event.eventId} (${event.eventType}) queued locally: ${errText}`);
    const attemptIso = new Date().toISOString();
    this.queue = this.queue.map((e) =>
      e.eventId === event.eventId || e.idempotencyKey === event.idempotencyKey
        ? {
            ...e,
            lastError: errText,
            retryAttempts: (e.retryAttempts || 0) + 1,
            lastAttemptAt: attemptIso,
          }
        : e
    );
    this.saveQueue();
    this.state.failedEventsCount = this.queue.length;
    this.state.pendingQueueLength = this.queue.length;
    this.state.lastError = errText;
    this.state.status = 'ERROR';
    this.saveState();

    this.scheduleRetry();
  }

  private scheduleRetry(): void {
    if (this.retryTimeout) return;
    this.retryTimeout = setTimeout(() => {
      this.retryTimeout = null;
      this.retryFailedEvents();
    }, this.backoffMs);

    // Exponential backoff
    this.backoffMs = Math.min(this.maxBackoffMs, this.backoffMs * 2);
  }

  public async retryFailedEvents(): Promise<{
    processed: number;
    successCount: number;
    failedCount: number;
  }> {
    if (this.queue.length === 0) {
      this.state.failedEventsCount = 0;
      this.state.pendingQueueLength = 0;
      this.state.isRetrying = false;
      this.saveState();
      return { processed: 0, successCount: 0, failedCount: 0 };
    }

    this.state.isRetrying = true;
    this.saveState();

    let successCount = 0;
    let failedCount = 0;
    const remainingQueue: AnalysisSyncEvent[] = [];

    for (const evt of [...this.queue]) {
      try {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 3500) : null;

        const resp = await fetch('/api/intelligence/events/dispatch', {
          method: 'POST',
          headers: getApiAuthHeaders({
            'Content-Type': 'application/json',
            'X-Paanagam-Source': 'paanagam-pos',
          }),
          body: JSON.stringify(evt),
          signal: controller?.signal,
        });

        if (timer) clearTimeout(timer);

        if (resp.ok) {
          successCount++;
          this.state.lastSuccessfulTransferAt = new Date().toISOString();
          this.state.latestAcknowledgedEventId = evt.eventId;
          this.state.latestAcknowledgedEventType = evt.eventType;
        } else {
          failedCount++;
          remainingQueue.push({
            ...evt,
            lastError: `Server responded with ${resp.status}`,
            retryAttempts: (evt.retryAttempts || 0) + 1,
            lastAttemptAt: new Date().toISOString(),
          });
        }
      } catch (err: any) {
        failedCount++;
        remainingQueue.push({
          ...evt,
          lastError: err?.message || 'Network unreachable',
          retryAttempts: (evt.retryAttempts || 0) + 1,
          lastAttemptAt: new Date().toISOString(),
        });
      }
    }

    this.queue = remainingQueue;
    this.saveQueue();

    this.state.isRetrying = false;
    this.state.failedEventsCount = this.queue.length;
    this.state.pendingQueueLength = this.queue.length;
    if (this.queue.length === 0) {
      this.state.status = 'CONNECTED';
      this.state.lastError = undefined;
      this.backoffMs = 2000;
    } else {
      this.state.status = 'ERROR';
      this.state.lastError = remainingQueue[0]?.lastError || this.state.lastError;
      this.scheduleRetry();
    }
    this.saveState();

    return {
      processed: successCount + failedCount,
      successCount,
      failedCount,
    };
  }

  public async retryEventById(eventId: string): Promise<{
    ok: boolean;
    acknowledged: boolean;
    error?: string;
  }> {
    const target = this.queue.find((e) => e.eventId === eventId);
    if (!target) {
      return { ok: false, acknowledged: false, error: 'Event not found in failed sync queue.' };
    }
    this.state.isRetrying = true;
    this.saveState();
    const res = await this.dispatchAnalysisEvent(target);
    this.state.isRetrying = false;
    this.saveState();
    return {
      ok: res.ok,
      acknowledged: res.acknowledged,
      error: res.error,
    };
  }

  public clearQueue(): void {
    this.queue = [];
    this.saveQueue();
    this.state.failedEventsCount = 0;
    this.state.pendingQueueLength = 0;
    this.state.lastError = undefined;
    this.saveState();
  }
}

export const realtimeAnalysisSyncService = new RealtimeAnalysisSyncService();
