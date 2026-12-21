export class SingleFlight<K, V> {
  private readonly inFlight = new Map<K, Promise<V>>();

  run(key: K, operation: () => Promise<V>, onJoin?: () => void): Promise<V> {
    const existing = this.inFlight.get(key);
    if (existing) {
      onJoin?.();
      return existing;
    }

    const promise = Promise.resolve().then(operation);
    this.inFlight.set(key, promise);
    void promise.then(
      () => this.clearIfCurrent(key, promise),
      () => this.clearIfCurrent(key, promise),
    );
    return promise;
  }

  get size(): number {
    return this.inFlight.size;
  }

  private clearIfCurrent(key: K, promise: Promise<V>): void {
    if (this.inFlight.get(key) === promise) this.inFlight.delete(key);
  }
}
