import { useSyncExternalStore } from 'react';
import type { JobDto, MatchUploadResult } from '@who-ruined/contracts';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { uploadDemo, type UploadProgress } from './api.js';
import { validateDemo } from './validation.js';

export const batchLimit = 3;

// Keep only the IDs returned to this tab, never file names, bytes or Steam links.
// Restored IDs are navigation hints, not permission to poll arbitrary jobs.
const storageKey = 'wrc.uploads.v1';
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,159}$/u);
const receipt = z.strictObject({ matchId: id, jobId: id });
const receiptLimit = 20;
const sessionSchema = z.strictObject({
  receipts: z.array(receipt).max(receiptLimit),
  interrupted: z.boolean(),
});

function readSession(): z.infer<typeof sessionSchema> {
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (raw && raw.length < 8192) return sessionSchema.parse(JSON.parse(raw));
  } catch { /* Invalid or blocked storage cannot prevent uploads. */ }
  return { receipts: [], interrupted: false };
}

// A future Steam adapter must verify the recording before providing this action.
// Neither the input URL nor the code belongs in a persisted receipt.
export interface VerifiedSteamMatch {
  map: string;
  rounds: number;
  teamSize: number | null;
  submit: (signal: AbortSignal) => Promise<MatchUploadResult>;
}

type Source = File | VerifiedSteamMatch;
type TransferState =
  | { kind: 'waiting'; source: Source }
  | { kind: 'sending'; source: Source; progress?: UploadProgress }
  | { kind: 'rejected'; error: 'INVALID_DEMO' | 'SIZE_LIMIT' | 'EMPTY_FILE' }
  | { kind: 'failed'; source: Source; error: unknown; loaded: number | undefined }
  | { kind: 'cancelled'; source: Source }
  | { kind: 'accepted'; result: MatchUploadResult; finished: boolean };

export interface Transfer {
  id: number;
  name: string;
  size: number | null;
  state: TransferState;
}

function occupiesSlot({ state }: Transfer) {
  return state.kind === 'waiting' || state.kind === 'sending' || state.kind === 'failed'
    || (state.kind === 'accepted' && !state.finished);
}

export function freeSlots(entries: readonly Transfer[], restored: number) {
  return Math.max(0, batchLimit - entries.filter(occupiesSlot).length - restored);
}

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}

// The API accepts one demo per request. Keep the current batch in this tab while
// switching routes and release each File immediately after the server accepts it.
class UploadQueue {
  private readonly session = readSession();
  interrupted = this.session.interrupted;
  private entries: readonly Transfer[] = [];
  private readonly subscribers = new Set<() => void>();
  private current: { id: number; controller: AbortController } | undefined;
  private sequence = 0;

  snapshot = () => this.entries;

  jobFor(matchId: string) {
    return this.session.receipts.find((item) => item.matchId === matchId)?.jobId;
  }

  subscribe = (listener: () => void) => {
    this.subscribers.add(listener);
    return () => this.subscribers.delete(listener);
  };

  private publish(entries: readonly Transfer[]) {
    this.entries = entries;
    const pending = entries.some(({ state }) => state.kind === 'waiting' || state.kind === 'sending');
    if (pending !== this.session.interrupted) {
      this.session.interrupted = pending;
      this.persist();
    }
    for (const listener of this.subscribers) listener();
  }

  private persist() {
    try { window.sessionStorage.setItem(storageKey, JSON.stringify(this.session)); }
    catch { /* Continue with the in-memory queue if storage is unavailable. */ }
  }

  private update(id: number, state: TransferState) {
    this.publish(this.entries.map((entry) => entry.id === id ? { ...entry, state } : entry));
  }

  select(sources: readonly Source[], restored: number) {
    if (!sources.length || sources.length > freeSlots(this.entries, restored)) return;
    const pending = this.entries.filter(occupiesSlot);
    this.interrupted = false;
    const entries = sources.map((source): Transfer => {
      if (!(source instanceof File)) {
        return { id: ++this.sequence, name: source.map, size: null, state: { kind: 'waiting', source } };
      }
      const error = source.size === 0 ? 'EMPTY_FILE' : validateDemo(source);
      return {
        id: ++this.sequence, name: source.name, size: source.size,
        state: error ? { kind: 'rejected', error } : { kind: 'waiting', source },
      };
    });
    this.publish([...pending, ...entries]);
    void this.process();
    return { autoOpen: !restored && !pending.length && entries.length === 1 ? entries[0]?.id : undefined };
  }

  finish(job: JobDto) {
    if (!['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(job.status)) return;
    const next = this.entries.map((entry) => {
      const { state } = entry;
      if (state.kind !== 'accepted' || state.finished || state.result.jobId !== job.id || state.result.matchId !== job.matchId) return entry;
      return { ...entry, state: { ...state, finished: true } };
    });
    if (next.some((entry, index) => entry !== this.entries[index])) this.publish(next);
  }

  cancel(id: number) {
    if (this.current?.id === id) this.current.controller.abort();
  }

  remove(id: number) {
    if (this.current?.id !== id) this.publish(this.entries.filter((entry) => entry.id !== id));
  }

  retry(id: number, restored: number) {
    const state = this.entries.find((entry) => entry.id === id)?.state;
    if (state?.kind !== 'failed' && state?.kind !== 'cancelled') return;
    if (state.kind === 'cancelled' && !freeSlots(this.entries, restored)) return;
    this.update(id, { kind: 'waiting', source: state.source });
    void this.process();
  }

  private async process() {
    if (this.current) return;
    const entry = this.entries.find(({ state }) => state.kind === 'waiting');
    if (!entry || entry.state.kind !== 'waiting') return;
    const { id, state: { source } } = entry;
    const controller = new AbortController();
    this.current = { id, controller };
    window.addEventListener('beforeunload', warnBeforeUnload);
    this.update(id, { kind: 'sending', source });
    let loaded: number | undefined;
    try {
      const result = source instanceof File
        ? await uploadDemo(source, controller.signal, (progress) => {
          if (controller.signal.aborted) return;
          loaded = progress.sent ? undefined : progress.loaded;
          this.update(id, { kind: 'sending', source, progress });
        })
        : await source.submit(controller.signal);
      const saved = receipt.safeParse({ matchId: result.matchId, jobId: result.jobId });
      if (saved.success) {
        this.session.receipts = [saved.data, ...this.session.receipts.filter((item) => item.matchId !== result.matchId)].slice(0, receiptLimit);
        this.persist();
      }
      const previous = this.entries.filter((item) => item.state.kind !== 'accepted' || item.state.result.jobId !== result.jobId);
      this.publish(previous.map((item) => item.id !== id ? item : {
        ...item, state: { kind: 'accepted', result, finished: result.reuseStatus === 'RESULT_READY' },
      }));
    } catch (error) {
      this.update(id, controller.signal.aborted ? { kind: 'cancelled', source } : { kind: 'failed', source, error, loaded });
    } finally {
      this.current = undefined;
      window.removeEventListener('beforeunload', warnBeforeUnload);
      void this.process();
    }
  }
}

export const uploadQueue = new UploadQueue();

export function useTransfers() {
  return useSyncExternalStore(uploadQueue.subscribe, uploadQueue.snapshot, uploadQueue.snapshot);
}

export function useFileSize() {
  const { t, i18n } = useTranslation('home');
  return (bytes: number) => {
    const mib = bytes / (1024 * 1024);
    const size = new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: mib < 0.01 ? 6 : 2 }).format(mib);
    return t('size-mib', '{{size}} MiB', { size });
  };
}
