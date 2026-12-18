import type { EvictionPolicy, EvictionResult } from './EvictionPolicy.js';

interface FrequencyBucket<K> {
  frequency: bigint;
  previous?: FrequencyBucket<K>;
  next?: FrequencyBucket<K>;
  leastRecent?: Node<K>;
  mostRecent?: Node<K>;
}

interface Node<K> {
  key: K;
  bucket: FrequencyBucket<K>;
  previous?: Node<K>;
  next?: Node<K>;
}

export class LfuEvictionPolicy<K> implements EvictionPolicy<K> {
  private readonly nodes = new Map<K, Node<K>>();
  private readonly buckets = new Map<bigint, FrequencyBucket<K>>();
  private leastFrequent?: FrequencyBucket<K>;
  private mostFrequent?: FrequencyBucket<K>;

  onGet(key: K): void {
    const node = this.nodes.get(key);
    if (node) this.incrementFrequency(node);
  }

  onSet(key: K): void {
    const existing = this.nodes.get(key);
    if (existing) {
      this.incrementFrequency(existing);
      return;
    }

    let bucket = this.buckets.get(1n);
    if (!bucket) {
      bucket = this.createBucket(1n);
      this.prependBucket(bucket);
    }

    const node: Node<K> = { key, bucket };
    this.nodes.set(key, node);
    this.appendNode(bucket, node);
  }

  onDelete(key: K): void {
    const node = this.nodes.get(key);
    if (!node) return;

    this.nodes.delete(key);
    this.removeNode(node);
  }

  onClear(): void {
    this.nodes.clear();
    this.buckets.clear();
    this.leastFrequent = undefined;
    this.mostFrequent = undefined;
  }

  evict(): EvictionResult<K> {
    const leastRecent = this.leastFrequent?.leastRecent;
    return leastRecent ? { evicted: true, key: leastRecent.key } : { evicted: false };
  }

  private incrementFrequency(node: Node<K>): void {
    const currentBucket = node.bucket;
    const nextFrequency = currentBucket.frequency + 1n;
    let nextBucket = this.buckets.get(nextFrequency);

    if (!nextBucket) {
      nextBucket = this.createBucket(nextFrequency);
      this.insertBucketAfter(currentBucket, nextBucket);
    }

    this.removeNode(node);
    node.bucket = nextBucket;
    this.appendNode(nextBucket, node);
  }

  private createBucket(frequency: bigint): FrequencyBucket<K> {
    const bucket: FrequencyBucket<K> = { frequency };
    this.buckets.set(frequency, bucket);
    return bucket;
  }

  private prependBucket(bucket: FrequencyBucket<K>): void {
    bucket.next = this.leastFrequent;
    if (this.leastFrequent) {
      this.leastFrequent.previous = bucket;
    } else {
      this.mostFrequent = bucket;
    }
    this.leastFrequent = bucket;
  }

  private insertBucketAfter(
    current: FrequencyBucket<K>,
    bucket: FrequencyBucket<K>,
  ): void {
    bucket.previous = current;
    bucket.next = current.next;
    if (current.next) {
      current.next.previous = bucket;
    } else {
      this.mostFrequent = bucket;
    }
    current.next = bucket;
  }

  private appendNode(bucket: FrequencyBucket<K>, node: Node<K>): void {
    node.previous = bucket.mostRecent;
    node.next = undefined;
    if (bucket.mostRecent) {
      bucket.mostRecent.next = node;
    } else {
      bucket.leastRecent = node;
    }
    bucket.mostRecent = node;
  }

  private removeNode(node: Node<K>): void {
    const bucket = node.bucket;
    if (node.previous) {
      node.previous.next = node.next;
    } else {
      bucket.leastRecent = node.next;
    }
    if (node.next) {
      node.next.previous = node.previous;
    } else {
      bucket.mostRecent = node.previous;
    }
    node.previous = undefined;
    node.next = undefined;

    if (!bucket.leastRecent) {
      this.removeBucket(bucket);
    }
  }

  private removeBucket(bucket: FrequencyBucket<K>): void {
    this.buckets.delete(bucket.frequency);
    if (bucket.previous) {
      bucket.previous.next = bucket.next;
    } else {
      this.leastFrequent = bucket.next;
    }
    if (bucket.next) {
      bucket.next.previous = bucket.previous;
    } else {
      this.mostFrequent = bucket.previous;
    }
    bucket.previous = undefined;
    bucket.next = undefined;
  }
}
