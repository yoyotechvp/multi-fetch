/**
 * 重试逻辑模块
 * 实现指数退避策略的错误重试机制
 *
 * 设计决策：
 * 1. 使用指数退避而非固定间隔，避免在服务端恢复瞬间产生请求洪峰
 * 2. 使用异步函数和 Promise，与现代 JavaScript 生态保持一致
 * 3. 提供详细的尝试信息，便于调试和监控
 * 4. 区分可重试错误和不可重试错误，避免无效重试
 */

import type { RetryConfig } from './types.js';

/**
 * 可重试的错误代码
 * 只有这些错误类型会触发重试
 */
const RETRYABLE_ERROR_CODES = [
  'ECONNRESET', // 连接被重置
  'ECONNREFUSED', // 连接被拒绝
  'ETIMEDOUT', // 连接超时
  'ENOTFOUND', // DNS 解析失败
  'EAI_AGAIN', // 临时 DNS 失败
  'ECONNABORTED', // 连接中止
  'EPIPE', // 管道破裂
  'EPROTO', // 协议错误
];

/**
 * 检查错误是否应该触发重试
 *
 * @param error - 错误对象
 * @returns 是否应该重试
 */
export function isRetryableError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  // 检查错误代码
  const code = (error as NodeJS.ErrnoException).code;
  if (code && RETRYABLE_ERROR_CODES.includes(code)) {
    return true;
  }

  // 检查错误消息中的关键字
  const message = error.message.toLowerCase();
  const retryablePatterns = [
    'timeout',
    'network',
    'econn',
    'enotfound',
    'eai_again',
    'socket',
    'connection',
    'abort',
  ];

  if (retryablePatterns.some((pattern) => message.includes(pattern))) {
    return true;
  }

  // HTTP 5xx 错误也应该重试
  const statusCode = (error as { statusCode?: number }).statusCode;
  if (typeof statusCode === 'number' && statusCode >= 500 && statusCode < 600) {
    return true;
  }

  // 检查 fetch 相关的网络错误
  if (error.name === 'TypeError' && message.includes('fetch')) {
    return true;
  }

  return false;
}

/**
 * 计算退避延迟时间
 * 使用指数退避算法：delay = baseDelay * 2^attempt
 *
 * 例如：baseDelay=500ms
 * - 第 1 次重试：500ms
 * - 第 2 次重试：1000ms
 * - 第 3 次重试：2000ms
 *
 * @param attempt - 当前尝试次数（从 0 开始）
 * @param baseDelay - 基础延迟时间（毫秒）
 * @returns 应该等待的毫秒数
 */
export function calculateBackoffDelay(
  attempt: number,
  baseDelay: number
): number {
  // 指数退避：baseDelay * 2^attempt
  const delay = baseDelay * Math.pow(2, attempt);

  // 添加随机抖动（jitter），避免多个客户端同时重试
  // 抖动范围为 ±25%
  const jitter = delay * 0.25 * (Math.random() * 2 - 1);

  return Math.floor(delay + jitter);
}

/**
 * 延迟函数
 * 返回一个在指定时间后 resolve 的 Promise
 *
 * @param ms - 延迟毫秒数
 * @returns Promise
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 重试结果
 */
export interface RetryResult<T> {
  /** 执行结果 */
  result: T;
  /** 实际尝试次数 */
  attempts: number;
  /** 是否成功 */
  success: boolean;
  /** 最后一次错误（如果失败） */
  lastError?: Error;
}

/**
 * 重试包装器
 * 对异步函数应用重试逻辑
 *
 * @param fn - 要执行的异步函数
 * @param config - 重试配置
 * @param onRetry - 重试回调（用于日志或进度更新）
 * @returns 函数执行结果
 * @throws 最后一次尝试的错误
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  config: RetryConfig,
  onRetry?: (attempt: number, error: Error, nextDelay: number) => void
): Promise<RetryResult<T>> {
  const { maxRetries, baseDelay, useExponentialBackoff } = config;

  let lastError: Error | undefined;

  // 尝试执行，包括初始尝试和重试
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      // 执行目标函数
      const result = await fn();

      // 成功，返回结果
      return {
        result,
        attempts: attempt + 1,
        success: true,
      };
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));

      // 检查是否是最后一次尝试
      if (attempt >= maxRetries) {
        break;
      }

      // 检查错误是否应该触发重试
      if (!isRetryableError(lastError)) {
        // 不可重试的错误，直接抛出
        return {
          result: undefined as T,
          attempts: attempt + 1,
          success: false,
          lastError,
        };
      }

      // 计算延迟时间
      const delay = useExponentialBackoff
        ? calculateBackoffDelay(attempt, baseDelay)
        : baseDelay;

      // 调用重试回调
      if (onRetry) {
        onRetry(attempt + 1, lastError, delay);
      }

      // 等待后重试
      await sleep(delay);
    }
  }

  // 所有尝试都失败
  return {
    result: undefined as T,
    attempts: maxRetries + 1,
    success: false,
    lastError,
  };
}

/**
 * 创建默认重试配置
 *
 * @param overrides - 覆盖的配置项
 * @returns 完整的重试配置
 */
export function createRetryConfig(
  overrides?: Partial<RetryConfig>
): RetryConfig {
  return {
    maxRetries: 3,
    baseDelay: 500,
    useExponentialBackoff: true,
    ...overrides,
  };
}
