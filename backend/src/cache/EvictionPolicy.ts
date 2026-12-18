export type EvictionResult<K> =
  | { evicted: false }
  | { evicted: true; key: K };

export interface EvictionPolicy<K> {
  onGet(key: K): void;
  onSet(key: K): void;
  onDelete(key: K): void;
  onClear(): void;
  evict(): EvictionResult<K>;
}
