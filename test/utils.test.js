import { expect } from 'chai';
import {
  getFilenameFromUrl,
  isValidUrl,
  sleep
} from '../src/utils.js';

describe('Utils Module', function() {
  describe('getFilenameFromUrl', function() {
    it('should extract filename from URL with path', function() {
      const url = 'https://example.com/files/document.pdf';
      const filename = getFilenameFromUrl(url);
      expect(filename).to.equal('document.pdf');
    });

    it('should extract filename from URL with query parameters', function() {
      const url = 'https://example.com/files/image.jpg?size=large';
      const filename = getFilenameFromUrl(url);
      expect(filename).to.equal('image.jpg');
    });

    it('should return default name for URL without filename', function() {
      const url = 'https://example.com/';
      const filename = getFilenameFromUrl(url);
      expect(filename).to.equal('download');
    });

    it('should return default name for invalid URL', function() {
      const url = 'not-a-valid-url';
      const filename = getFilenameFromUrl(url);
      expect(filename).to.equal('download');
    });
  });

  describe('isValidUrl', function() {
    it('should return true for valid HTTP URL', function() {
      const result = isValidUrl('https://example.com');
      expect(result).to.be.true;
    });

    it('should return true for valid HTTPS URL', function() {
      const result = isValidUrl('https://example.com/path');
      expect(result).to.be.true;
    });

    it('should return false for invalid URL', function() {
      const result = isValidUrl('not-a-valid-url');
      expect(result).to.be.false;
    });

    it('should return false for empty string', function() {
      const result = isValidUrl('');
      expect(result).to.be.false;
    });
  });

  describe('sleep', function() {
    it('should resolve after specified time', async function() {
      this.timeout(1000);
      const start = Date.now();
      await sleep(100);
      const elapsed = Date.now() - start;
      expect(elapsed).to.be.at.least(100);
    });
  });
});
