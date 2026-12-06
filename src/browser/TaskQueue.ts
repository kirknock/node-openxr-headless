/**
 * Runs async tasks one after another, each once all those queued before it
 * have settled, so what they send reaches a page in the order it happened.
 * A failed task does not stop the ones after it.
 */
export class TaskQueue {
  /** Settles when the last queued task has. */
  private tail: Promise<void> = Promise.resolve();

  /** Queues a task; settles as the task does. */
  run(task: () => Promise<void>): Promise<void> {
    const run = this.tail.then(task);
    this.tail = run.catch(() => undefined);
    return run;
  }

  /** Settles once everything queued so far has. */
  idle(): Promise<void> {
    return this.run(() => Promise.resolve());
  }
}
