export class KeyedRequestQueue<Key> {
  private readonly tails = new Map<Key, Promise<void>>();

  enqueue<Result>(key: Key, task: () => Result | Promise<Result>): Promise<Result> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const result = previous.then(task);
    const tail = result.then(() => undefined, () => undefined);
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return result;
  }
}