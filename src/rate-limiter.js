/**
 * Token Bucket Rate Limiter
 * Used to control download speed by limiting bytes per second
 */
export class TokenBucket {
  /**
   * Create a new token bucket rate limiter
   * @param {number} rateBytesPerSecond - Maximum bytes per second
   * @param {number} bucketSize - Bucket size in bytes (default: rateBytesPerSecond)
   */
  constructor(rateBytesPerSecond, bucketSize = null) {
    this.rateBytesPerSecond = rateBytesPerSecond;
    this.bucketSize = bucketSize || rateBytesPerSecond;
    this.tokens = this.bucketSize;
    this.lastRefillTime = Date.now();
  }

  /**
   * Refill tokens based on elapsed time
   */
  refill() {
    const now = Date.now();
    const elapsedMs = now - this.lastRefillTime;
    const tokensToAdd = (elapsedMs / 1000) * this.rateBytesPerSecond;
    
    this.tokens = Math.min(this.bucketSize, this.tokens + tokensToAdd);
    this.lastRefillTime = now;
  }

  /**
   * Consume tokens from the bucket
   * @param {number} bytes - Number of bytes to consume
   * @returns {number} Number of milliseconds to wait before consuming (0 if can consume immediately)
   */
  consume(bytes) {
    this.refill();
    
    if (this.tokens >= bytes) {
      this.tokens -= bytes;
      return 0;
    }
    
    // Calculate wait time needed to get enough tokens
    const tokensNeeded = bytes - this.tokens;
    const waitTimeMs = (tokensNeeded / this.rateBytesPerSecond) * 1000;
    return waitTimeMs;
  }

  /**
   * Wait until the specified number of bytes can be consumed
   * @param {number} bytes - Number of bytes to wait for
   * @returns {Promise<void>}
   */
  async throttle(bytes) {
    const waitTime = this.consume(bytes);
    if (waitTime > 0) {
      await new Promise(resolve => setTimeout(resolve, waitTime));
      // After waiting, consume the tokens
      this.tokens -= Math.min(bytes, this.tokens);
    }
  }
}

/**
 * Create a rate limiter from KB/s string
 * @param {number} kbPerSecond - Kilobytes per second
 * @returns {TokenBucket|null} Token bucket instance or null if no limit
 */
export function createRateLimiter(kbPerSecond) {
  if (!kbPerSecond || kbPerSecond <= 0) {
    return null;
  }
  const bytesPerSecond = kbPerSecond * 1024;
  return new TokenBucket(bytesPerSecond);
}
