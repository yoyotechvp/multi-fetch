/**
 * Retry 模块单元测试
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  isRetryableError,
  calculateBackoffDelay,
  sleep,
  withRetry,
  createRetryConfig,
} from './retry.js';

describe('retry', () => {
  describe('isRetryableError', () => {
    it('should return true for network error codes', () => {
      const error = new Error('Connection refused') as NodeJS.ErrnoException;
      error.code = 'ECONNREFUSED';
      assert.strictEqual(isRetryableError(error), true);
    });

    it('should return true for timeout errors', () => {
      const error = new Error('Request timeout') as NodeJS.ErrnoException;
      error.code = 'ETIMEDOUT';
      assert.strictEqual(isRetryableError(error), true);
    });

    it('should return true for DNS errors', () => {
      const error = new Error('DNS lookup failed') as NodeJS.ErrnoException;
      error.code = 'ENOTFOUND';
      assert.strictEqual(isRetryableError(error), true);
    });

    it('should return true for HTTP 5xx errors', () => {
      const error = new Error('Server Error') as Error & { statusCode?: number };
      error.statusCode = 503;
      assert.strictEqual(isRetryableError(error), true);
    });

    it('should return false for HTTP 4xx errors', () => {
      const error = new Error('Not Found') as Error & { statusCode?: number };
      error.statusCode = 404;
      assert.strictEqual(isRetryableError(error), false);
    });

    it('should return false for non-Error objects', () => {
      assert.strictEqual(isRetryableError('string error'), false);
      assert.strictEqual(isRetryableError(null), false);
      assert.strictEqual(isRetryableError(undefined), false);
    });

    it('should return true for timeout in message', () => {
      const error = new Error('Connection timeout');
      assert.strictEqual(isRetryableError(error), true);
    });

    it('should return true for network in message', () => {
      const error = new Error('Network error occurred');
      assert.strictEqual(isRetryableError(error), true);
    });
  });

  describe('calculateBackoffDelay', () => {
    it('should calculate exponential backoff', () => {
      // baseDelay = 500
      // attempt 0: 500 * 2^0 = 500
      // attempt 1: 500 * 2^1 = 1000
      // attempt 2: 500 * 2^2 = 2000
      const delay0 = calculateBackoffDelay(0, 500);
      const delay1 = calculateBackoffDelay(1, 500);
      const delay2 = calculateBackoffDelay(2, 500);

      // Allow for jitter (±25%)
      assert.ok(delay0 >= 375 && delay0 <= 625, `delay0: ${delay0}`);
      assert.ok(delay1 >= 750 && delay1 <= 1250, `delay1: ${delay1}`);
      assert.ok(delay2 >= 1500 && delay2 <= 2500, `delay2: ${delay2}`);
    });

    it('should add jitter to delay', () => {
      const delays: number[] = [];
      for (let i = 0; i < 10; i++) {
        delays.push(calculateBackoffDelay(1, 1000));
      }
      // Not all delays should be exactly the same (jitter effect)
      const uniqueDelays = new Set(delays);
      assert.ok(uniqueDelays.size > 1, 'Jitter should produce different delays');
    });
  });

  describe('sleep', () => {
    it('should delay for specified milliseconds', async () => {
      const start = Date.now();
      await sleep(50);
      const elapsed = Date.now() - start;
      assert.ok(elapsed >= 45, `Expected at least 45ms, got ${elapsed}ms`);
    });
  });

  describe('withRetry', () => {
    it('should return result on first success', async () => {
      const fn = () => Promise.resolve('success');
      const result = await withRetry(fn, { maxRetries: 3, baseDelay: 10, useExponentialBackoff: true });

      assert.strictEqual(result.success, true);
      assert.strictEqual(result.result, 'success');
      assert.strictEqual(result.attempts, 1);
    });

    it('should retry on retryable errors', async () => {
      let attempts = 0;
      const fn = () => {
        attempts++;
        if (attempts < 3) {
          const error = new Error('Network error') as NodeJS.ErrnoException;
          error.code = 'ECONNRESET';
          return Promise.reject(error);
        }
        return Promise.resolve('success');
      };

      const result = await withRetry(fn, { maxRetries: 3, baseDelay: 10, useExponentialBackoff: true });

      assert.strictEqual(result.success, true);
      assert.strictEqual(result.attempts, 3);
    });

    it('should not retry on non-retryable errors', async () => {
      let attempts = 0;
      const fn = () => {
        attempts++;
        const error = new Error('Not Found') as Error & { statusCode?: number };
        error.statusCode = 404;
        return Promise.reject(error);
      };

      const result = await withRetry(fn, { maxRetries: 3, baseDelay: 10, useExponentialBackoff: true });

      assert.strictEqual(result.success, false);
      assert.strictEqual(result.attempts, 1);
    });

    it('should fail after max retries', async () => {
      let attempts = 0;
      const fn = () => {
        attempts++;
        const error = new Error('Timeout') as NodeJS.ErrnoException;
        error.code = 'ETIMEDOUT';
        return Promise.reject(error);
      };

      const result = await withRetry(fn, { maxRetries: 2, baseDelay: 10, useExponentialBackoff: true });

      assert.strictEqual(result.success, false);
      assert.strictEqual(result.attempts, 3); // initial + 2 retries
      assert.ok(result.lastError);
    });

    it('should call onRetry callback', async () => {
      const retryCalls: Array<{ attempt: number; delay: number }> = [];
      const fn = () => {
        const error = new Error('Network error') as NodeJS.ErrnoException;
        error.code = 'ECONNRESET';
        return Promise.reject(error);
      };

      await withRetry(
        fn,
        { maxRetries: 2, baseDelay: 10, useExponentialBackoff: true },
        (attempt, error, delay) => {
          retryCalls.push({ attempt, delay });
        }
      );

      assert.strictEqual(retryCalls.length, 2);
      assert.strictEqual(retryCalls[0].attempt, 1);
      assert.strictEqual(retryCalls[1].attempt, 2);
    });
  });

  describe('createRetryConfig', () => {
    it('should create default config', () => {
      const config = createRetryConfig();
      assert.strictEqual(config.maxRetries, 3);
      assert.strictEqual(config.baseDelay, 500);
      assert.strictEqual(config.useExponentialBackoff, true);
    });

    it('should merge overrides', () => {
      const config = createRetryConfig({ maxRetries: 5, baseDelay: 1000 });
      assert.strictEqual(config.maxRetries, 5);
      assert.strictEqual(config.baseDelay, 1000);
      assert.strictEqual(config.useExponentialBackoff, true);
    });
  });
});
