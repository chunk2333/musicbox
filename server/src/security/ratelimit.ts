/**
 * 全局限速兜底（设计文档 §9.4）：按 IP 的滑动窗口计数，
 * 防止异常高频请求拖垮服务。超限返回 429。
 */
export class RateLimiter {
  private buckets = new Map<string, { count: number; resetAt: number }>();
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly limitPerMinute: number,
    private readonly windowMs = 60_000,
  ) {}

  /** true = 放行；false = 超限 */
  check(key: string): boolean {
    const now = Date.now();
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      this.ensureSweep();
      return true;
    }
    bucket.count += 1;
    if (bucket.count > this.limitPerMinute) {
      this.ensureSweep();
      return false;
    }
    return true;
  }

  reset(): void {
    this.buckets.clear();
  }

  private ensureSweep(): void {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => {
      const now = Date.now();
      for (const [key, bucket] of this.buckets) {
        if (bucket.resetAt <= now) this.buckets.delete(key);
      }
    }, this.windowMs);
    this.sweepTimer.unref?.();
  }

  dispose(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }
}