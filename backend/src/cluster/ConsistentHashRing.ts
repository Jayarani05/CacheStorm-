export type HashFunction = (value: string) => number;

export interface RingOptions {
  virtualNodes?: number;
  hash?: HashFunction;
}

interface RingToken {
  position: number;
  nodeId: string;
  virtualNode: number;
}

const hash32: HashFunction = (value) => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
};

const compareToken = (left: RingToken, right: RingToken): number =>
  left.position - right.position ||
  left.nodeId.localeCompare(right.nodeId) ||
  left.virtualNode - right.virtualNode;

export class ConsistentHashRing {
  private readonly tokens: RingToken[] = [];
  private readonly nodes = new Set<string>();
  private readonly virtualNodes: number;
  private readonly hash: HashFunction;

  constructor(options: RingOptions = {}) {
    this.virtualNodes = options.virtualNodes ?? 100;
    if (!Number.isSafeInteger(this.virtualNodes) || this.virtualNodes < 1 ||
        this.virtualNodes > 10_000) {
      throw new RangeError('virtualNodes must be between 1 and 10000');
    }
    this.hash = options.hash ?? hash32;
  }

  addNode(nodeId: string): void {
    this.validateNodeId(nodeId);
    if (this.nodes.has(nodeId)) throw new Error(`Node ${nodeId} already exists on the ring`);
    this.nodes.add(nodeId);
    for (let virtualNode = 0; virtualNode < this.virtualNodes; virtualNode += 1) {
      this.tokens.push({
        position: this.hash(`${nodeId}#${virtualNode}`) >>> 0,
        nodeId,
        virtualNode,
      });
    }
    this.tokens.sort(compareToken);
  }

  removeNode(nodeId: string): boolean {
    if (!this.nodes.delete(nodeId)) return false;
    const remaining = this.tokens.filter((token) => token.nodeId !== nodeId);
    this.tokens.length = 0;
    this.tokens.push(...remaining);
    return true;
  }

  locate(key: string): string | undefined {
    if (!this.tokens.length) return undefined;
    const position = this.hash(key) >>> 0;
    let low = 0;
    let high = this.tokens.length;
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2);
      if (this.tokens[middle]!.position < position) low = middle + 1;
      else high = middle;
    }
    return this.tokens[low === this.tokens.length ? 0 : low]!.nodeId;
  }

  hasNode(nodeId: string): boolean {
    return this.nodes.has(nodeId);
  }

  get nodeCount(): number {
    return this.nodes.size;
  }

  get tokenCount(): number {
    return this.tokens.length;
  }

  private validateNodeId(nodeId: string): void {
    if (typeof nodeId !== 'string' || nodeId.trim().length === 0) {
      throw new TypeError('Node id must be a non-empty string');
    }
  }
}

export { hash32 as deterministicHash32 };
