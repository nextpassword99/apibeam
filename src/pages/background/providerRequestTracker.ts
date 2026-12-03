type RequestEntry<Response> =
  | { kind: "in-flight" }
  | { kind: "completed"; response: Response; expiresAt: number };

export type RequestClaim<Response> =
  | { kind: "new" }
  | { kind: "in-flight" }
  | { kind: "completed"; response: Response };

export class ProviderRequestTracker<Key, Response> {
  private readonly entries = new Map<Key, RequestEntry<Response>>();

  constructor(
    private readonly retentionMs = 10 * 60 * 1000,
    private readonly maxCompletedEntries = 1000,
    private readonly now: () => number = Date.now,
  ) {}

  claim(key: Key): RequestClaim<Response> {
    this.removeExpiredEntries();
    const entry = this.entries.get(key);
    if (entry?.kind === "in-flight") return { kind: "in-flight" };
    if (entry?.kind === "completed") return { kind: "completed", response: entry.response };

    this.entries.set(key, { kind: "in-flight" });
    return { kind: "new" };
  }

  complete(key: Key, response: Response): boolean {
    if (this.entries.get(key)?.kind !== "in-flight") return false;

    this.entries.set(key, {
      kind: "completed",
      response,
      expiresAt: this.now() + this.retentionMs,
    });
    this.trimCompletedEntries();
    return true;
  }

  release(key: Key): void {
    if (this.entries.get(key)?.kind === "completed") this.entries.delete(key);
  }

  private removeExpiredEntries(): void {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.kind === "completed" && entry.expiresAt <= now) this.entries.delete(key);
    }
  }

  private trimCompletedEntries(): void {
    const completed = Array.from(this.entries)
      .filter((entry): entry is [Key, Extract<RequestEntry<Response>, { kind: "completed" }>] => entry[1].kind === "completed");
    const excess = completed.length - this.maxCompletedEntries;
    for (const [key] of completed.slice(0, Math.max(0, excess))) this.entries.delete(key);
  }
}