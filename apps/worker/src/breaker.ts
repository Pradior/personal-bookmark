/**
 * 简易熔断器
 *
 * 用途：某个外部依赖（无头浏览器、企业微信）连续失败时，先停一段时间，
 * 别让每条任务都白等一次超时。
 *
 * 之前 browser.ts 和 wecomNotify.ts 各写了一份，逻辑一样、常量不同，
 * 改一处忘另一处就会行为不一致，所以收成一个工厂。
 */
export type Breaker = {
  /** 是否处于熔断中（冷却结束后会自动恢复并清零计数） */
  isOpen(): boolean;
  /** 记一次失败；达到阈值就开启冷却 */
  fail(): void;
  /** 记一次成功：清零 */
  succeed(): void;
  /** 手动复位（自检用） */
  reset(): void;
};

export type BreakerOptions = {
  /** 连续失败多少次后熔断 */
  threshold: number;
  /** 冷却时长（毫秒） */
  cooldownMs: number;
  /** 日志前缀，便于分辨是哪个依赖 */
  label: string;
};

export function createBreaker({ threshold, cooldownMs, label }: BreakerOptions): Breaker {
  let failures = 0;
  let openUntil = 0;

  return {
    isOpen(): boolean {
      if (openUntil === 0) return false;
      if (Date.now() < openUntil) return true;
      // 冷却结束：给一次机会
      openUntil = 0;
      failures = 0;
      return false;
    },

    fail(): void {
      failures += 1;
      if (failures >= threshold) {
        openUntil = Date.now() + cooldownMs;
        console.warn(
          `[${label}] 连续失败 ${failures} 次，暂停 ${Math.round(cooldownMs / 60_000)} 分钟`,
        );
      }
    },

    succeed(): void {
      failures = 0;
      openUntil = 0;
    },

    reset(): void {
      failures = 0;
      openUntil = 0;
    },
  };
}
