import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

import {
  readUrlsFromFile,
  getFilenameFromUrl,
  resolveFilePath,
  ensureDir,
  formatBytes,
  sleep,
  isValidUrl
} from '../dist/utils.js';

import {
  calculateBackoffDelay,
  isRetryableError
} from '../dist/retry.js';

describe('utils.ts', () => {
  describe('readUrlsFromFile', () => {
    it('should read URLs from file', () => {
      const testFile = path.join(__dirname, 'fixtures', 'test-urls.txt');
      const urls = readUrlsFromFile(testFile);
      assert.ok(urls.length > 0);
      assert.ok(urls.includes('https://example.com/file1.txt'));
    });

    it('should filter comments and empty lines', () => {
      const testFile = path.join(__dirname, 'fixtures', 'test-urls-with-comments.txt');
      const urls = readUrlsFromFile(testFile);
      assert.strictEqual(urls.length, 2);
      assert.ok(!urls.some(url => url.startsWith('#')));
    });
  });

  describe('getFilenameFromUrl', () => {
    it('should extract filename from URL', () => {
      assert.strictEqual(getFilenameFromUrl('https://example.com/path/to/file.txt'), 'file.txt');
    });

    it('should generate filename for URL without path', () => {
      const filename = getFilenameFromUrl('https://example.com/');
      assert.ok(filename.startsWith('download_'));
    });
  });

  describe('resolveFilePath', () => {
    const testDir = path.join(__dirname, 'fixtures', 'test-output');

    before(() => {
      ensureDir(testDir);
    });

    after(() => {
      fs.rmSync(testDir, { recursive: true, force: true });
    });

    it('should return path if file does not exist', () => {
      const result = resolveFilePath(testDir, 'nonexistent.txt');
      assert.strictEqual(result, path.join(testDir, 'nonexistent.txt'));
    });

    it('should rename file when strategy is rename', () => {
      const existingFile = path.join(testDir, 'existing.txt');
      fs.writeFileSync(existingFile, 'test');

      const result = resolveFilePath(testDir, 'existing.txt', 'rename');
      assert.strictEqual(result, path.join(testDir, 'existing_1.txt'));
    });

    it('should return same path when strategy is overwrite', () => {
      const existingFile = path.join(testDir, 'overwrite.txt');
      fs.writeFileSync(existingFile, 'test');

      const result = resolveFilePath(testDir, 'overwrite.txt', 'overwrite');
      assert.strictEqual(result, path.join(testDir, 'overwrite.txt'));
    });
  });

  describe('formatBytes', () => {
    it('should format bytes correctly', () => {
      assert.strictEqual(formatBytes(0), '0 B');
      assert.strictEqual(formatBytes(1024), '1 KB');
      assert.strictEqual(formatBytes(1048576), '1 MB');
    });
  });

  describe('sleep', () => {
    it('should delay execution', async () => {
      const start = Date.now();
      await sleep(100);
      const elapsed = Date.now() - start;
      assert.ok(elapsed >= 90);
    });
  });

  describe('isValidUrl', () => {
    it('should return true for valid URLs', () => {
      assert.strictEqual(isValidUrl('https://example.com'), true);
      assert.strictEqual(isValidUrl('http://localhost:3000'), true);
    });

    it('should return false for invalid URLs', () => {
      assert.strictEqual(isValidUrl('not-a-url'), false);
      assert.strictEqual(isValidUrl(''), false);
    });
  });
});

describe('retry.ts', () => {
  describe('calculateBackoffDelay', () => {
    it('should calculate exponential backoff', () => {
      const baseDelay = 500;
      const maxDelay = 10000;

      const delay0 = calculateBackoffDelay(0, baseDelay, maxDelay);
      const delay1 = calculateBackoffDelay(1, baseDelay, maxDelay);
      const delay2 = calculateBackoffDelay(2, baseDelay, maxDelay);

      assert.ok(delay0 >= 500 && delay0 < 600);
      assert.ok(delay1 >= 1000 && delay1 < 1100);
      assert.ok(delay2 >= 2000 && delay2 < 2200);
    });

    it('should cap at maxDelay', () => {
      const delay = calculateBackoffDelay(10, 500, 1000);
      assert.ok(delay <= 1100);
    });
  });

  describe('isRetryableError', () => {
    it('should identify retryable errors', () => {
      assert.strictEqual(isRetryableError(new Error('ECONNRESET')), true);
      assert.strictEqual(isRetryableError(new Error('ETIMEDOUT')), true);
      assert.strictEqual(isRetryableError(new Error('HTTP 503')), true);
      assert.strictEqual(isRetryableError(new Error('HTTP 429')), true);
    });

    it('should identify non-retryable errors', () => {
      assert.strictEqual(isRetryableError(new Error('HTTP 404')), false);
      assert.strictEqual(isRetryableError(new Error('HTTP 401')), false);
    });
  });
});
