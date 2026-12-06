/**
 * Applies values one at a time, keeping only the newest one that arrives
 * while another is being applied: frames that would be stale by their turn
 * are never decoded.
 */
export class LatestFrame<T> {
  private pending: { value: T; done: PromiseWithResolvers<void> } | null = null;
  private draining = false;

  constructor(private readonly apply: (value: T) => Promise<void>) {}

  /**
   * Resolves once this value, or a newer one pushed while it waited, is
   * applied; rejects if that one fails.
   */
  push(value: T): Promise<void> {
    if (this.pending === null) this.pending = { value, done: Promise.withResolvers<void>() };
    else this.pending.value = value;
    const { promise } = this.pending.done;
    void this.drain();
    return promise;
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    while (this.pending !== null) {
      const { value, done } = this.pending;
      this.pending = null;
      try {
        await this.apply(value);
        done.resolve();
      } catch (err) {
        done.reject(err);
      }
    }
    this.draining = false;
  }
}
