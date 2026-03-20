/**
 * 重试机制模块
 * 实现指数退避重试策略
 * 
 * 设计决策：
 * - 使用指数退避避免服务器过载
 * - 添加随机抖动防止重试风暴
 * - 支持可配置的最大重试次数和基础延迟
 */

import { sleep } from './utils.js';

/**
 * 重试配置选项
 */
export interface RetryOptions {
  maxRetries: number;
  baseDelay: number;
  maxDelay: number;
}

/**
 * 重试结果
 */
export interface RetryResult<T> {
  result: T | null;
  attempts: number;
  lastError: Error | null;
}

/**
 * 默认重试配置
 * - 最大重试次数: 3
 * - 基础延迟: 500ms
 * - 最大延迟: 10000ms (10秒)
 */
const DEFAULT_RETRY_OPTIONS: RetryOptions = {
  maxRetries: 3,
  baseDelay: 500,
  maxDelay: 10000
};

/**
 * 带重试的异步操作执行器
 * 
 * 重试策略：指数退避 + 随机抖动
 * 延迟计算公式: min(baseDelay * 2^attempt, maxDelay) + jitter
 * 
 * 示例（baseDelay=500ms）:
 * - 第1次重试: ~500ms
 * - 第2次重试: ~1000ms
 * - 第3次重试: ~2000ms
 * 
 * @param fn - 要执行的异步函数
 * @param options - 重试配置选项
 * @returns 重试结果对象
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  options: Partial<RetryOptions> = {}
): Promise<RetryResult<T>> {
  const opts = { ...DEFAULT_RETRY_OPTIONS, ...options };
  let lastError: Error | null = null;
  let attempts = 0;
  
  while (attempts <= opts.maxRetries) {
    attempts++;
    
    try {
      const result = await fn();
      return { result, attempts, lastError: null };
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      
      if (attempts > opts.maxRetries) {
        break;
      }
      
      const delay = calculateBackoffDelay(attempts - 1, opts.baseDelay, opts.maxDelay);
      
      console.log(`  Retry ${attempts}/${opts.maxRetries} after ${delay}ms: ${lastError.message}`);
      
      await sleep(delay);
    }
  }
  
  return { result: null, attempts, lastError };
}

/**
 * 计算指数退避延迟时间
 * 
 * 算法说明：
 * 1. 基础延迟乘以 2 的 attempt 次方
 * 2. 限制在最大延迟范围内
 * 3. 添加 10% 的随机抖动
 * 
 * @param attempt - 当前重试次数（从 0 开始）
 * @param baseDelay - 基础延迟（毫秒）
 * @param maxDelay - 最大延迟（毫秒）
 * @returns 计算后的延迟时间（毫秒）
 */
export function calculateBackoffDelay(attempt: number, baseDelay: number, maxDelay: number): number {
  const delay = Math.min(baseDelay * Math.pow(2, attempt), maxDelay);
  
  const jitter = delay * 0.1 * Math.random();
  
  return Math.floor(delay + jitter);
}

/**
 * 判断错误是否可重试
 * 
 * 可重试的错误类型：
 * - 网络错误: ECONNRESET, ETIMEDOUT, ENOTFOUND, ECONNREFUSED
 * - HTTP 状态码: 429 (Too Many Requests), 502, 503, 504
 * 
 * @param error - 错误对象
 * @returns 是否应该重试
 */
export function isRetryableError(error: Error): boolean {
  const retryablePatterns = [
    /ECONNRESET/i,
    /ETIMEDOUT/i,
    /ENOTFOUND/i,
    /ECONNREFUSED/i,
    /network/i,
    /socket/i,
    /503/,
    /502/,
    /504/,
    /429/
  ];
  
  const message = error.message.toLowerCase();
  return retryablePatterns.some(pattern => pattern.test(message));
}
