import { expect } from 'chai';
import { TokenBucket, createRateLimiter } from '../src/rate-limiter.js';

describe('Rate Limiter Module', function() {
  this.timeout(10000);

  describe('TokenBucket', function() {
    it('should create a token bucket with specified rate', function() {
      const bucket = new TokenBucket(1024); // 1KB/s
      expect(bucket.rateBytesPerSecond).to.equal(1024);
      expect(bucket.bucketSize).to.equal(1024);
      expect(bucket.tokens).to.equal(1024);
    });

    it('should allow immediate consumption if tokens available', function() {
      const bucket = new TokenBucket(1024);
      const waitTime = bucket.consume(100);
      expect(waitTime).to.equal(0);
      expect(bucket.tokens).to.equal(924);
    });

    it('should return wait time when not enough tokens', function() {
      const bucket = new TokenBucket(100); // 100 bytes/s
      bucket.tokens = 0; // Empty the bucket
      
      const waitTime = bucket.consume(50); // Request 50 bytes
      expect(waitTime).to.be.greaterThan(0);
      expect(waitTime).to.be.approximately(500, 50); // ~500ms to get 50 tokens at 100/s
    });

    it('should refill tokens over time', async function() {
      const bucket = new TokenBucket(1000); // 1000 bytes/s
      bucket.tokens = 0; // Empty the bucket
      bucket.lastRefillTime = Date.now() - 100; // 100ms ago
      
      bucket.refill();
      
      // Should have refilled ~100 tokens (1000 * 0.1s)
      expect(bucket.tokens).to.be.approximately(100, 10);
    });

    it('should throttle when rate limit exceeded', async function() {
      const bucket = new TokenBucket(100); // 100 bytes/s
      bucket.tokens = 0; // Empty the bucket
      
      const startTime = Date.now();
      await bucket.throttle(50); // Request 50 bytes
      const elapsed = Date.now() - startTime;
      
      // Should have waited ~500ms to get 50 tokens at 100/s
      expect(elapsed).to.be.at.least(400);
    });

    it('should not throttle if tokens available', async function() {
      const bucket = new TokenBucket(1024);
      bucket.tokens = 1024; // Full bucket
      
      const startTime = Date.now();
      await bucket.throttle(100);
      const elapsed = Date.now() - startTime;
      
      // Should complete immediately
      expect(elapsed).to.be.below(50);
    });

    it('should cap tokens at bucket size', function() {
      const bucket = new TokenBucket(100);
      bucket.tokens = 100;
      bucket.lastRefillTime = Date.now() - 2000; // 2 seconds ago
      
      bucket.refill();
      
      // Should be capped at bucket size, not 100 + 200
      expect(bucket.tokens).to.equal(100);
    });
  });

  describe('createRateLimiter', function() {
    it('should create rate limiter for positive kb/s', function() {
      const limiter = createRateLimiter(10); // 10 KB/s
      expect(limiter).to.be.instanceOf(TokenBucket);
      expect(limiter.rateBytesPerSecond).to.equal(10240); // 10 * 1024
    });

    it('should return null for zero rate', function() {
      const limiter = createRateLimiter(0);
      expect(limiter).to.be.null;
    });

    it('should return null for negative rate', function() {
      const limiter = createRateLimiter(-1);
      expect(limiter).to.be.null;
    });

    it('should return null for undefined rate', function() {
      const limiter = createRateLimiter(undefined);
      expect(limiter).to.be.null;
    });
  });
});
