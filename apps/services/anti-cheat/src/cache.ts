type LookupStatus = { status: string };
const maxEntries = 2048;
const failureTtlMs = 15_000;

export class BanCache<T extends LookupStatus> {
  private readonly entries = new Map<string, { value: T; expires: number }>();
  private readonly pending = new Map<string, Promise<T>>();

  constructor(private readonly ttlMs: number, private readonly now: () => number) {}

  remember(id: string, value: T) {
    const incomplete = ['UNAVAILABLE', 'ERROR', 'PARTIAL', 'RATE_LIMITED'].includes(value.status);
    this.entries.set(id, {
      value, expires: this.now() + (incomplete ? Math.min(failureTtlMs, this.ttlMs) : this.ttlMs),
    });
    if (this.entries.size > maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
  }

  async getMany(ids: readonly string[], load: (missing: string[]) => Promise<Map<string, T>>): Promise<Map<string, T>> {
    const results = new Map<string, T | Promise<T>>();
    const missing: string[] = [];
    for (const id of ids) {
      const cached = this.entries.get(id);
      if (cached) this.entries.delete(id);
      const pending = this.pending.get(id);
      if (cached && cached.expires > this.now()) {
        this.entries.set(id, cached);
        results.set(id, cached.value);
      } else if (pending) {
        results.set(id, pending);
      } else {
        missing.push(id);
      }
    }

    if (missing.length) {
      const batch = load(missing);
      for (const id of missing) {
        const request = batch.then(values => {
          const value = values.get(id);
          if (!value) throw new Error('Lookup did not cover requested player');
          this.remember(id, value);
          return value;
        }).finally(() => this.pending.delete(id));
        this.pending.set(id, request);
        results.set(id, request);
      }
    }
    return new Map(await Promise.all(
      [...results].map(async ([id, result]) => [id, await result] as const),
    ));
  }
}
