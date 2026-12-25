export const WATCH_COMPLETION_THRESHOLD = 0.85;
export const MIN_RESUME_SECONDS = 5;
export const PROGRESS_SAVE_INTERVAL_MS = 5000;
export const MAX_WATCH_DELTA_PER_REQUEST = 60;

export interface WatchProgressRecord {
  videoId: string;
  positionSeconds: number;
  durationSeconds: number;
  watchedSeconds: number;
  completed: boolean;
  isShort?: boolean;
  progressPercent: number;
  remainingSeconds: number;
  watchedAt: string;
}

export interface ContinueWatchingItem extends WatchProgressRecord {
  title: string;
  channelName: string;
  channelId?: string;
  thumbnailUrl: string;
  views: number;
  category: string;
}

const LOCAL_STORAGE_KEY = "streamly:watch-progress:v1";

export function computeWatchProgressMetrics(params: {
  positionSeconds: number;
  durationSeconds: number;
  watchedSeconds: number;
  previouslyCompleted?: boolean;
  reset?: boolean;
  threshold?: number;
}): {
  positionSeconds: number;
  durationSeconds: number;
  watchedSeconds: number;
  completed: boolean;
  progressPercent: number;
  remainingSeconds: number;
} {
  const threshold = params.threshold ?? WATCH_COMPLETION_THRESHOLD;
  const duration =
    Number.isFinite(params.durationSeconds) && params.durationSeconds > 0
      ? params.durationSeconds
      : 0;

  if (params.reset) {
    return {
      positionSeconds: 0,
      durationSeconds: duration,
      watchedSeconds: 0,
      completed: false,
      progressPercent: 0,
      remainingSeconds: Math.round(duration),
    };
  }

  const rawPos =
    Number.isFinite(params.positionSeconds) && params.positionSeconds >= 0
      ? params.positionSeconds
      : 0;
  const positionSeconds = duration > 0 ? Math.min(rawPos, duration) : rawPos;

  const rawWatched =
    Number.isFinite(params.watchedSeconds) && params.watchedSeconds >= 0
      ? params.watchedSeconds
      : 0;
  const watchedSeconds = duration > 0 ? Math.min(rawWatched, duration) : rawWatched;

  const completed =
    Boolean(params.previouslyCompleted) ||
    (duration > 0 && watchedSeconds >= duration * threshold);

  const progressPercent =
    duration > 0
      ? Math.min(100, Math.max(0, Math.round((positionSeconds / duration) * 100)))
      : 0;

  const remainingSeconds =
    duration > 0 ? Math.max(0, Math.round(duration - positionSeconds)) : 0;

  return {
    positionSeconds,
    durationSeconds: duration,
    watchedSeconds,
    completed,
    progressPercent,
    remainingSeconds,
  };
}

export function shouldOfferResume(
  record: Pick<
    WatchProgressRecord,
    "positionSeconds" | "durationSeconds" | "completed"
  > | null
): boolean {
  if (!record || record.completed) return false;
  if (record.positionSeconds < MIN_RESUME_SECONDS) return false;
  if (
    record.durationSeconds > 0 &&
    record.positionSeconds >= record.durationSeconds - MIN_RESUME_SECONDS
  ) {
    return false;
  }
  return true;
}

export function formatRemainingDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins > 0) return `${mins}m ${secs}s left`;
  return `${secs}s left`;
}

function readLocalStore(): Record<string, WatchProgressRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalStore(store: Record<string, WatchProgressRecord>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

function makeLocalKey(videoId: string | number, userScope = "anon"): string {
  return `${userScope}:${String(videoId)}`;
}

export function loadLocalWatchProgress(
  videoId: string | number,
  userScope = "anon"
): WatchProgressRecord | null {
  const store = readLocalStore();
  return store[makeLocalKey(videoId, userScope)] || null;
}

export function saveLocalWatchProgress(params: {
  videoId: string | number;
  positionSeconds: number;
  durationSeconds: number;
  watchedDeltaSeconds: number;
  isShort?: boolean;
  reset?: boolean;
  userScope?: string;
}): WatchProgressRecord {
  const scope = params.userScope || "anon";
  const key = makeLocalKey(params.videoId, scope);
  const store = readLocalStore();
  const existing = store[key];
  const delta =
    Number.isFinite(params.watchedDeltaSeconds) && params.watchedDeltaSeconds > 0
      ? Math.min(params.watchedDeltaSeconds, MAX_WATCH_DELTA_PER_REQUEST)
      : 0;

  const metrics = computeWatchProgressMetrics({
    positionSeconds: params.positionSeconds,
    durationSeconds: params.durationSeconds || existing?.durationSeconds || 0,
    watchedSeconds: params.reset ? 0 : (existing?.watchedSeconds || 0) + delta,
    previouslyCompleted: existing?.completed,
    reset: params.reset,
  });

  const record: WatchProgressRecord = {
    videoId: String(params.videoId),
    ...metrics,
    isShort: params.isShort ?? existing?.isShort,
    watchedAt: new Date().toISOString(),
  };

  store[key] = record;
  writeLocalStore(store);
  return record;
}

export function listLocalContinueWatching(
  userScope = "anon"
): WatchProgressRecord[] {
  const store = readLocalStore();
  const prefix = `${userScope}:`;
  return Object.entries(store)
    .filter(([k, item]) => k.startsWith(prefix) && shouldOfferResume(item) && !item.isShort)
    .map(([, item]) => item)
    .sort((a, b) => Date.parse(b.watchedAt) - Date.parse(a.watchedAt));
}
