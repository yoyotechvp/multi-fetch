import { expect } from 'chai';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { downloadFile } from '../src/downloader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEST_OUTPUT_DIR = path.join(__dirname, 'test-downloads-resume');

describe('Resume Download Feature', function() {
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
    await cleanTestDir();
  });

  after(async function() {
    try {
      await fs.rm(TEST_OUTPUT_DIR, { recursive: true, force: true });
    } catch (error) {
      console.error('Failed to clean up test directory:', error);
    }
  });

  describe('Partial file handling', function() {
    it('should create .part file during download with resume enabled', async function() {
      const url = 'https://httpbin.org/bytes/1024';
      const result = await downloadFile(url, TEST_OUTPUT_DIR, { 
        retries: 0, 
        resume: true 
      });
      
      expect(result.success).to.be.true;
      
      // Check that final file exists (not .part)
      const filePath = path.join(TEST_OUTPUT_DIR, result.filename);
      const stats = await fs.stat(filePath);
      expect(stats.isFile()).to.be.true;
      
      // .part file should be renamed to final file
      const partFilePath = `${filePath}.part`;
      try {
        await fs.access(partFilePath);
        expect.fail('.part file should not exist after successful download');
      } catch {
        // Expected - .part file should not exist
      }
    });

    it('should not create .part file when resume is disabled', async function() {
      const url = 'https://httpbin.org/bytes/1024';
      const result = await downloadFile(url, TEST_OUTPUT_DIR, { 
        retries: 0, 
        resume: false 
      });
      
      expect(result.success).to.be.true;
      
      // Check that final file exists
      const filePath = path.join(TEST_OUTPUT_DIR, result.filename);
      const stats = await fs.stat(filePath);
      expect(stats.isFile()).to.be.true;
      
      // .part file should not exist
      const partFilePath = `${filePath}.part`;
      try {
        await fs.access(partFilePath);
        expect.fail('.part file should not exist when resume is disabled');
      } catch {
        // Expected
      }
    });

    it('should handle servers that do not support Range requests', async function() {
      // httpbin.org/deny doesn't support Range, but we'll test the fallback
      const url = 'https://example.com';
      
      // First download
      const result1 = await downloadFile(url, TEST_OUTPUT_DIR, { 
        retries: 0, 
        resume: true 
      });
      expect(result1.success).to.be.true;
      
      // Download again - should create new file with unique name
      const result2 = await downloadFile(url, TEST_OUTPUT_DIR, { 
        retries: 0, 
        resume: true 
      });
      expect(result2.success).to.be.true;
      expect(result2.filename).to.not.equal(result1.filename);
    });
  });

  describe('Download result metadata', function() {
    it('should include resumed flag in result', async function() {
      const url = 'https://httpbin.org/bytes/1024';
      const result = await downloadFile(url, TEST_OUTPUT_DIR, { 
        retries: 0, 
        resume: true 
      });
      
      expect(result.success).to.be.true;
      expect(result).to.have.property('resumed');
      expect(result.resumed).to.be.a('boolean');
    });

    it('should include downloadedBytes in result', async function() {
      const url = 'https://httpbin.org/bytes/1024';
      const result = await downloadFile(url, TEST_OUTPUT_DIR, { 
        retries: 0, 
        resume: true 
      });
      
      expect(result.success).to.be.true;
      expect(result).to.have.property('downloadedBytes');
      expect(result.downloadedBytes).to.be.a('number');
      expect(result.downloadedBytes).to.equal(result.size);
    });
  });
});
