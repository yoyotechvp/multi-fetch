import { expect } from 'chai';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { downloadFile, downloadMultipleFiles } from '../src/downloader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEST_OUTPUT_DIR = path.join(__dirname, 'test-downloads');

describe('Downloader Module', function() {
  // Increase timeout for network operations
  this.timeout(30000);

  async function cleanTestDir() {
    try {
      await fs.rm(TEST_OUTPUT_DIR, { recursive: true, force: true });
      await fs.mkdir(TEST_OUTPUT_DIR, { recursive: true });
    } catch (error) {
      console.error('Failed to setup test directory:', error);
    }
  }

  beforeEach(async function() {
    // Clean test directory before each test
    await cleanTestDir();
  });

  after(async function() {
    // Clean up test output directory after all tests
    try {
      await fs.rm(TEST_OUTPUT_DIR, { recursive: true, force: true });
    } catch (error) {
      console.error('Failed to clean up test directory:', error);
    }
  });

  describe('downloadFile', function() {
    it('should download a file successfully', async function() {
      const url = 'https://example.com';
      const result = await downloadFile(url, TEST_OUTPUT_DIR, 0);
      
      expect(result.url).to.equal(url);
      expect(result.success).to.be.true;
      expect(result.filename).to.be.a('string');
      expect(result.size).to.be.a('number');
      expect(result.error).to.be.undefined;

      // Verify file exists
      const filePath = path.join(TEST_OUTPUT_DIR, result.filename);
      const stats = await fs.stat(filePath);
      expect(stats.isFile()).to.be.true;
      expect(stats.size).to.equal(result.size);
    });

    it('should handle invalid URL', async function() {
      const url = 'not-a-valid-url';
      const result = await downloadFile(url, TEST_OUTPUT_DIR, 0);
      
      expect(result.url).to.equal(url);
      expect(result.success).to.be.false;
      expect(result.error).to.include('Invalid URL');
    });

    it('should generate unique filenames for duplicate downloads', async function() {
      const url = 'https://example.com';
      
      // Download same URL twice
      const result1 = await downloadFile(url, TEST_OUTPUT_DIR, 0);
      const result2 = await downloadFile(url, TEST_OUTPUT_DIR, 0);
      
      expect(result1.success).to.be.true;
      expect(result2.success).to.be.true;
      
      // Filenames should be different
      expect(result1.filename).to.not.equal(result2.filename);
      
      // Second file should have counter suffix
      expect(result2.filename).to.include('_1');
    });
  });

  describe('downloadMultipleFiles', function() {
    it('should download multiple files concurrently', async function() {
      const urls = [
        'https://example.com',
        'https://httpbin.org/image/png',
        'https://httpbin.org/image/jpeg'
      ];

      const results = await downloadMultipleFiles(urls, TEST_OUTPUT_DIR, {
        concurrency: 2,
        retries: 1
      });

      expect(results).to.have.lengthOf(3);
      
      // Check all results have URL and success status
      results.forEach((result, index) => {
        expect(result.url).to.equal(urls[index]);
        expect(result).to.have.property('success');
      });
    });

    it('should handle empty URL list', async function() {
      const urls = [];
      const results = await downloadMultipleFiles(urls, TEST_OUTPUT_DIR);
      expect(results).to.have.lengthOf(0);
    });

    it('should call onProgress callback for each completed download', async function() {
      const urls = [
        'https://example.com',
        'https://httpbin.org/image/png'
      ];

      const progressUpdates = [];
      
      await downloadMultipleFiles(urls, TEST_OUTPUT_DIR, {
        concurrency: 2,
        retries: 0,
        onProgress: (result) => {
          progressUpdates.push(result);
        }
      });

      expect(progressUpdates).to.have.lengthOf(2);
      progressUpdates.forEach(result => {
        expect(result).to.have.property('url');
        expect(result).to.have.property('success');
      });
    });
  });
});
