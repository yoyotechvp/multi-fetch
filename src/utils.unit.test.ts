/**
 * Utils 模块单元测试
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  extractFilename,
  sanitizeFilename,
  getExtensionFromContentType,
  parseUrlList,
  formatFileSize,
  formatDuration,
  generateTaskId,
} from './utils.js';

describe('utils', () => {
  describe('extractFilename', () => {
    it('should extract filename from URL pathname', () => {
      assert.strictEqual(
        extractFilename('https://example.com/file.txt'),
        'file.txt'
      );
    });

    it('should use hostname when pathname is empty', () => {
      const result = extractFilename('https://example.com/');
      assert.strictEqual(result, 'example.com');
    });

    it('should handle URL with query parameters', () => {
      assert.strictEqual(
        extractFilename('https://example.com/file.txt?param=value'),
        'file.txt'
      );
    });

    it('should infer extension from Content-Type', () => {
      assert.strictEqual(
        extractFilename('https://example.com/file', 'image/jpeg'),
        'file.jpg'
      );
    });

    it('should return default name for invalid URL', () => {
      assert.strictEqual(extractFilename('not-a-url'), 'download');
    });
  });

  describe('sanitizeFilename', () => {
    it('should remove illegal characters', () => {
      assert.strictEqual(
        sanitizeFilename('file<>:"/\\|?*.txt'),
        'file_________.txt'
      );
    });

    it('should trim whitespace', () => {
      assert.strictEqual(sanitizeFilename('  file.txt  '), 'file.txt');
    });

    it('should replace multiple spaces with single space', () => {
      assert.strictEqual(sanitizeFilename('file   name.txt'), 'file name.txt');
    });

    it('should limit length to 255 characters', () => {
      const longName = 'a'.repeat(300);
      assert.strictEqual(sanitizeFilename(longName).length, 255);
    });
  });

  describe('getExtensionFromContentType', () => {
    it('should return correct extension for known types', () => {
      assert.strictEqual(getExtensionFromContentType('image/jpeg'), 'jpg');
      assert.strictEqual(getExtensionFromContentType('application/json'), 'json');
      assert.strictEqual(getExtensionFromContentType('text/html'), 'html');
    });

    it('should handle Content-Type with charset', () => {
      assert.strictEqual(
        getExtensionFromContentType('text/html; charset=utf-8'),
        'html'
      );
    });

    it('should return undefined for unknown types', () => {
      assert.strictEqual(
        getExtensionFromContentType('application/x-custom'),
        undefined
      );
    });
  });

  describe('parseUrlList', () => {
    it('should parse URLs from content', () => {
      const content = `
https://example.com/file1.txt
https://example.com/file2.txt
`;
      const urls = parseUrlList(content);
      assert.strictEqual(urls.length, 2);
      assert.strictEqual(urls[0], 'https://example.com/file1.txt');
      assert.strictEqual(urls[1], 'https://example.com/file2.txt');
    });

    it('should skip empty lines', () => {
      const content = `
https://example.com/file1.txt

https://example.com/file2.txt
`;
      const urls = parseUrlList(content);
      assert.strictEqual(urls.length, 2);
    });

    it('should skip comment lines', () => {
      const content = `
# This is a comment
https://example.com/file1.txt
  # Indented comment
https://example.com/file2.txt
`;
      const urls = parseUrlList(content);
      assert.strictEqual(urls.length, 2);
    });

    it('should skip invalid URLs', () => {
      const content = `
https://example.com/file1.txt
not-a-valid-url
https://example.com/file2.txt
`;
      const urls = parseUrlList(content);
      assert.strictEqual(urls.length, 2);
    });

    it('should trim whitespace from URLs', () => {
      const content = '  https://example.com/file.txt  ';
      const urls = parseUrlList(content);
      assert.strictEqual(urls[0], 'https://example.com/file.txt');
    });
  });

  describe('formatFileSize', () => {
    it('should format bytes', () => {
      assert.strictEqual(formatFileSize(0), '0 B');
      assert.strictEqual(formatFileSize(100), '100.00 B');
    });

    it('should format kilobytes', () => {
      assert.strictEqual(formatFileSize(1024), '1.00 KB');
      assert.strictEqual(formatFileSize(1536), '1.50 KB');
    });

    it('should format megabytes', () => {
      assert.strictEqual(formatFileSize(1024 * 1024), '1.00 MB');
    });

    it('should format gigabytes', () => {
      assert.strictEqual(formatFileSize(1024 * 1024 * 1024), '1.00 GB');
    });
  });

  describe('formatDuration', () => {
    it('should format milliseconds', () => {
      assert.strictEqual(formatDuration(500), '500ms');
    });

    it('should format seconds', () => {
      assert.strictEqual(formatDuration(5000), '5s');
    });

    it('should format minutes and seconds', () => {
      assert.strictEqual(formatDuration(65000), '1m 5s');
    });

    it('should format hours, minutes and seconds', () => {
      assert.strictEqual(formatDuration(3665000), '1h 1m 5s');
    });
  });

  describe('generateTaskId', () => {
    it('should generate unique IDs', () => {
      const id1 = generateTaskId();
      const id2 = generateTaskId();
      assert.notStrictEqual(id1, id2);
    });

    it('should generate string IDs', () => {
      const id = generateTaskId();
      assert.strictEqual(typeof id, 'string');
      assert.ok(id.length > 0);
    });
  });
});
