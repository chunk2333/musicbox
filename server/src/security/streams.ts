/**
 * 单 IP 并发流限制（设计文档 §9.4）：默认 4，可配置，超出返回 429。
 * 音频流唯一出口 /api/public/stream/:trackId 使用。
 */
export class StreamGate {
  private counts = new Map<string, number>();

  constructor(private readonly limitProvider: () => number) {}

  tryAcquire(ip: string): boolean {
    const limit = Math.max(1, this.limitProvider());
    const current = this.counts.get(ip) ?? 0;
    if (current >= limit) return false;
    this.counts.set(ip, current + 1);
    return true;
  }

  release(ip: string): void {
    const current = this.counts.get(ip) ?? 0;
    if (current <= 1) this.counts.delete(ip);
    else this.counts.set(ip, current - 1);
  }

  active(): number {
    let sum = 0;
    for (const v of this.counts.values()) sum += v;
    return sum;
  }

  reset(): void {
    this.counts.clear();
  }
}