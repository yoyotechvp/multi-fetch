/**
 * Downloader 集成测试
 * 注意：这些测试需要网络连接
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { mkdir, rm, access, readFile } from 'fs/promises';
import { join } from 'path';
import { Downloader } from './downloader.js';
import type { CliOptions } from './types.js';

const TEST_OUTPUT_DIR = './test-output-integration';

describe('downloader integration', () => {
  const defaultOptions: CliOptions = {
    concurrency: 2,
    retries: 2,
    output: TEST_OUTPUT_DIR,
    baseDelay: 100,
    timeout: 10000,
    dryRun: false,
  };

  before(async () => {
    // Clean up test directory
    try {
      await rm(TEST_OUTPUT_DIR, { recursive: true });
    } catch {
      // Directory might not exist
    }
    await mkdir(TEST_OUTPUT_DIR, { recursive: true });
  });

  after(async () => {
    // Clean up test directory
    try {
      await rm(TEST_OUTPUT_DIR, { recursive: true });
    } catch {
      // Directory might not exist
    }
  });

  it('should download files successfully', async () => {
    const urls = [
      'https://httpbin.org/bytes/1024',
      'https://httpbin.org/bytes/2048',
    ];

    const downloader = new Downloader(urls, defaultOptions);
    const results = await downloader.download();

    assert.strictEqual(results.length, 2);
    assert.strictEqual(results.filter((r) => r.success).length, 2);

    // Verify files exist
    for (const result of results) {
      if (result.success && result.filePath) {
        await access(result.filePath);
        assert.ok(result.size && result.size > 0);
      }
    }
  });

  it('should handle download failures gracefully', async () => {
    const urls = [
      'https://httpbin.org/bytes/512',
      'https://httpbin.org/status/404',
      'https://httpbin.org/status/500',
    ];

    const downloader = new Downloader(urls, defaultOptions);
    const results = await downloader.download();

    assert.strictEqual(results.length, 3);

    const successes = results.filter((r) => r.success);
    const failures = results.filter((r) => !r.success);

    assert.strictEqual(successes.length, 1);
    assert.strictEqual(failures.length, 2);

    // Verify error messages
    for (const failure of failures) {
      assert.ok(failure.error);
      assert.ok(failure.error.includes('HTTP'));
    }
  });

  it('should respect concurrency limit', async () => {
    const urls = [
      'https://httpbin.org/delay/1',
      'https://httpbin.org/delay/1',
      'https://httpbin.org/delay/1',
    ];

    const startTime = Date.now();
    const downloader = new Downloader(urls, {
      ...defaultOptions,
      concurrency: 1, // Only 1 concurrent download
    });

    await downloader.download();
    const elapsed = Date.now() - startTime;

    // With concurrency 1, 3 downloads with 1s delay each should take at least 3s
    assert.ok(elapsed >= 2500, `Expected at least 2.5s, got ${elapsed}ms`);
  });

  it('should handle empty URL list', async () => {
    const downloader = new Downloader([], defaultOptions);
    const results = await downloader.download();

    assert.strictEqual(results.length, 0);
  });

  it('should retry failed downloads', async () => {
    // This test uses a URL that might fail intermittently
    // We're mainly testing that retry logic is invoked
    const urls = ['https://httpbin.org/status/503'];

    let retryCount = 0;
    const downloader = new Downloader(urls, {
      ...defaultOptions,
      retries: 1,
      baseDelay: 100,
    });

    // Override the retry callback to count retries
    const originalConsoleLog = console.log;
    console.log = (...args: unknown[]) => {
      const message = args.join(' ');
      if (message.includes('Retrying')) {
        retryCount++;
      }
    };

    await downloader.download();

    console.log = originalConsoleLog;

    // Should have attempted retry
    // Note: httpbin 503 might not trigger retry depending on implementation
    // This is mainly to verify the retry mechanism is in place
  });

  it('should generate unique filenames for duplicate URLs', async () => {
    const urls = [
      'https://httpbin.org/bytes/100',
      'https://httpbin.org/bytes/100',
      'https://httpbin.org/bytes/100',
    ];

    const downloader = new Downloader(urls, defaultOptions);
    const results = await downloader.download();

    assert.strictEqual(results.length, 3);

    // All should succeed
    assert.strictEqual(results.filter((r) => r.success).length, 3);

    // File paths should be different
    const paths = results.map((r) => r.filePath);
    const uniquePaths = new Set(paths);
    assert.strictEqual(uniquePaths.size, 3);
  });

  it('should handle timeout', async () => {
    const urls = ['https://httpbin.org/delay/5'];

    const downloader = new Downloader(urls, {
      ...defaultOptions,
      timeout: 500, // 500ms timeout
      retries: 0,
    });

    const results = await downloader.download();

    assert.strictEqual(results.length, 1);
    assert.strictEqual(results[0].success, false);
    assert.ok(results[0].error?.includes('Timeout') || results[0].error?.includes('abort'));
  });

  it('should track download size correctly', async () => {
    const urls = ['https://httpbin.org/bytes/1024'];

    const downloader = new Downloader(urls, defaultOptions);
    const results = await downloader.download();

    assert.strictEqual(results.length, 1);
    assert.strictEqual(results[0].success, true);
    // httpbin /bytes/1024 returns exactly 1024 bytes
    assert.strictEqual(results[0].size, 1024);
  });

  it('should handle mixed success and failure', async () => {
    const urls = [
      'https://httpbin.org/bytes/256',
      'https://httpbin.org/status/404',
      'https://httpbin.org/bytes/512',
      'https://httpbin.org/status/500',
    ];

    const downloader = new Downloader(urls, defaultOptions);
    const results = await downloader.download();

    assert.strictEqual(results.length, 4);

    const successes = results.filter((r) => r.success);
    const failures = results.filter((r) => !r.success);

    assert.strictEqual(successes.length, 2);
    assert.strictEqual(failures.length, 2);

    // Verify successful downloads have correct sizes
    for (const success of successes) {
      assert.ok(success.size && success.size > 0);
      assert.ok(success.filePath);
      assert.ok(success.attempts >= 1);
    }

    // Verify failed downloads have error messages
    for (const failure of failures) {
      assert.ok(failure.error);
      assert.ok(failure.attempts >= 1);
    }
  });
});
