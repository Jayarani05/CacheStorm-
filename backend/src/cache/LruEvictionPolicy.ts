import type { EvictionPolicy, EvictionResult } from './EvictionPolicy.js';

interface Node<K> {
  key: K;
  previous?: Node<K>;
  next?: Node<K>;
}

export class LruEvictionPolicy<K> implements EvictionPolicy<K> {
  private readonly nodes = new Map<K, Node<K>>();
  private leastRecent?: Node<K>;
  private mostRecent?: Node<K>;

  onGet(key: K): void {
    const node = this.nodes.get(key);
    if (node) this.moveToMostRecent(node);
  }

  onSet(key: K): void {
    const existing = this.nodes.get(key);
    if (existing) {
      this.moveToMostRecent(existing);
      return;
    }

    const node: Node<K> = { key };
    this.nodes.set(key, node);
    this.appendMostRecent(node);
  }

  onDelete(key: K): void {
    const node = this.nodes.get(key);
    if (!node) return;

    this.unlink(node);
    this.nodes.delete(key);
  }

  onClear(): void {
    this.nodes.clear();
    this.leastRecent = undefined;
    this.mostRecent = undefined;
  }

  evict(): EvictionResult<K> {
    return this.leastRecent
      ? { evicted: true, key: this.leastRecent.key }
      : { evicted: false };
  }

  private moveToMostRecent(node: Node<K>): void {
    if (node === this.mostRecent) return;
    this.unlink(node);
    this.appendMostRecent(node);
  }

  private appendMostRecent(node: Node<K>): void {
    node.previous = this.mostRecent;
    node.next = undefined;

    if (this.mostRecent) {
      this.mostRecent.next = node;
    } else {
      this.leastRecent = node;
    }

    this.mostRecent = node;
  }

  private unlink(node: Node<K>): void {
    if (node.previous) {
      node.previous.next = node.next;
    } else {
      this.leastRecent = node.next;
    }

    if (node.next) {
      node.next.previous = node.previous;
    } else {
      this.mostRecent = node.previous;
    }

    node.previous = undefined;
    node.next = undefined;
  }
}
