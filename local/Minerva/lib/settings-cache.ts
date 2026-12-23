export interface SettingsSnapshot<T> {
  readonly data: T | undefined;
  readonly error: string | null;
  readonly fetching: boolean;
  /** Monotonic notification counter; successful loads do not reset it. */
  readonly invalidated: number;
}

export type SettingsLoader<T> = () => T | PromiseLike<T>;

export interface SettingsLoadOptions {
  force?: boolean;
  maxAgeMs?: number;
}

export interface SettingsCacheOptions {
  now?: () => number;
  /** Subscribed entries and current requests are protected from eviction. */
  maxInactiveEntries?: number;
}

function scopedKey(family: string, cwd: string | null): string {
  // Preserve exact spelling, case, separators and whitespace without collisions.
  return `${family}:${JSON.stringify(cwd)}`;
}

export const settingsKeys = {
  shell: "shell",
  archives: "archives",
  grading: "grading",
  modelConfig: "models-config",
  auth: "auth-providers",
  runtimeModels: (cwd?: string | null) => scopedKey("runtime-models", cwd ?? null),
  skills: (cwd: string) => scopedKey("skills", cwd),
  plugins: (cwd: string) => scopedKey("plugins", cwd),
} as const;

const DEFAULT_MAX_AGE_MS = 30_000;
const DEFAULT_MAX_INACTIVE_ENTRIES = 128;
const EMPTY_SNAPSHOT: SettingsSnapshot<never> = Object.freeze({
  data: undefined,
  error: null,
  fetching: false,
  invalidated: 0,
});

interface CacheEntry {
  snapshot: SettingsSnapshot<unknown>;
  updatedAt: number | null;
  stale: boolean;
  generation: number;
  inFlight: { generation: number; promise: Promise<unknown> } | null;
  listeners: Set<() => void>;
}

/** Memory only. Callers own the value's shape and should treat cached data as immutable. */
export function createSettingsCache({
  now = Date.now,
  maxInactiveEntries = DEFAULT_MAX_INACTIVE_ENTRIES,
}: SettingsCacheOptions = {}) {
  if (!Number.isInteger(maxInactiveEntries) || maxInactiveEntries < 0) {
    throw new RangeError("maxInactiveEntries must be a non-negative integer");
  }

  const entries = new Map<string, CacheEntry>();

  function ensureEntry(key: string): CacheEntry {
    let entry = entries.get(key);
    if (!entry) {
      entry = {
        snapshot: EMPTY_SNAPSHOT,
        updatedAt: null,
        stale: true,
        generation: 0,
        inFlight: null,
        listeners: new Set(),
      };
    }
    // Mutation/subscription/load activity determines eviction order. Snapshot reads
    // stay pure and never allocate or retain an entry during React rendering.
    entries.delete(key);
    entries.set(key, entry);
    return entry;
  }

  function prune(): void {
    const inactive = [...entries].filter(([, entry]) => (
      entry.listeners.size === 0 && entry.inFlight === null
    ));
    for (let i = 0; i < inactive.length - maxInactiveEntries; i += 1) {
      entries.delete(inactive[i][0]);
    }
  }

  function publish(entry: CacheEntry, next: SettingsSnapshot<unknown>): void {
    const previous = entry.snapshot;
    if (
      Object.is(previous.data, next.data)
      && previous.error === next.error
      && previous.fetching === next.fetching
      && previous.invalidated === next.invalidated
    ) return;

    entry.snapshot = Object.freeze(next);
    for (const listener of [...entry.listeners]) listener();
  }

  function getSnapshot<T>(key: string): SettingsSnapshot<T> {
    return (entries.get(key)?.snapshot ?? EMPTY_SNAPSHOT) as SettingsSnapshot<T>;
  }

  function load<T>(
    key: string,
    loader: SettingsLoader<T>,
    { force = false, maxAgeMs = DEFAULT_MAX_AGE_MS }: SettingsLoadOptions = {},
  ): Promise<T> {
    const entry = ensureEntry(key);
    // A forced refresh also joins the request belonging to this generation.
    if (entry.inFlight) return entry.inFlight.promise as Promise<T>;
    if (
      !force && !entry.stale && entry.snapshot.data !== undefined
      && entry.updatedAt !== null && now() - entry.updatedAt < maxAgeMs
    ) return Promise.resolve(entry.snapshot.data as T);

    const generation = entry.generation;
    const isCurrent = () => (
      entries.get(key) === entry
      && entry.generation === generation
      && entry.inFlight?.promise === promise
    );
    const promise: Promise<T> = Promise.resolve().then(loader).then(
      (data) => {
        if (isCurrent()) {
          entry.inFlight = null;
          entry.updatedAt = now();
          entry.stale = false;
          publish(entry, { ...entry.snapshot, data, error: null, fetching: false });
          prune();
        }
        return data;
      },
      (error: unknown) => {
        if (isCurrent()) {
          entry.inFlight = null;
          entry.stale = true;
          publish(entry, {
            ...entry.snapshot,
            error: error instanceof Error ? error.message : String(error),
            fetching: false,
          });
          prune();
        }
        // Obsolete requests still settle for their original callers, without
        // changing data, errors, fetching, or the replacement request's slot.
        throw error;
      },
    );

    entry.inFlight = { generation, promise };
    publish(entry, { ...entry.snapshot, error: null, fetching: true });
    prune();
    return promise;
  }

  function write<T>(key: string, value: T): void {
    const entry = ensureEntry(key);
    entry.generation += 1;
    entry.inFlight = null;
    entry.updatedAt = now();
    entry.stale = false;
    publish(entry, { ...entry.snapshot, data: value, error: null, fetching: false });
    prune();
  }

  function invalidate(key: string): void {
    const entry = ensureEntry(key);
    entry.generation += 1;
    entry.inFlight = null;
    entry.stale = true;
    publish(entry, {
      ...entry.snapshot,
      error: null,
      fetching: false,
      invalidated: entry.snapshot.invalidated + 1,
    });
    prune();
  }

  function invalidateFamilies(...familyNames: string[]): void {
    const families = new Set(familyNames);
    // Notifications may synchronously subscribe/load and reorder the Map.
    const keys = [...entries.keys()].filter((key) => families.has(key.split(":", 1)[0]));
    for (const key of keys) {
      if (entries.has(key)) invalidate(key);
    }
  }

  function subscribe(key: string, listener: () => void): () => void {
    const entry = ensureEntry(key);
    // Two registrations of the same listener still have independent lifetimes.
    const subscription = () => listener();
    entry.listeners.add(subscription);
    prune();
    return () => {
      entry.listeners.delete(subscription);
      prune();
    };
  }

  return { getSnapshot, load, write, invalidate, invalidateFamilies, subscribe };
}

export const settingsCache = createSettingsCache();
