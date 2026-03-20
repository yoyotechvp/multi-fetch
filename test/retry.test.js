import { expect } from 'chai';
import { withRetry } from '../src/retry.js';

describe('Retry Module', function() {
  describe('withRetry', function() {
    it('should succeed on first attempt', async function() {
      let attempts = 0;
      const result = await withRetry(async () => {
        attempts++;
        return 'success';
      });
      expect(result).to.equal('success');
      expect(attempts).to.equal(1);
    });

    it('should retry on failure and eventually succeed', async function() {
      let attempts = 0;
      const result = await withRetry(async () => {
        attempts++;
        if (attempts < 3) {
          const error = new Error('Failed');
          error.status = 500;
          throw error;
        }
        return 'success';
      }, { maxRetries: 3 });
      expect(result).to.equal('success');
      expect(attempts).to.equal(3);
    });

    it('should fail after max retries', async function() {
      let attempts = 0;
      try {
        await withRetry(async () => {
          attempts++;
          const error = new Error('Failed');
          error.status = 500;
          throw error;
        }, { maxRetries: 2, baseDelay: 10 });
      } catch (error) {
        expect(error.message).to.equal('Failed');
        expect(attempts).to.equal(3); // 1 initial + 2 retries
      }
    });

    it('should use exponential backoff', async function() {
      this.timeout(5000);
      let attempts = 0;
      const delays = [];
      let lastAttemptTime = Date.now();

      try {
        await withRetry(async () => {
          const now = Date.now();
          if (attempts > 0) {
            delays.push(now - lastAttemptTime);
          }
          lastAttemptTime = now;
          attempts++;
          const error = new Error('Failed');
          error.status = 500;
          throw error;
        }, { maxRetries: 2, baseDelay: 100 });
      } catch (error) {
        expect(attempts).to.equal(3);
        expect(delays.length).to.equal(2);
        // First delay should be around 100ms, second around 200ms
        expect(delays[0]).to.be.at.least(100);
        expect(delays[1]).to.be.at.least(200);
      }
    });

    it('should not retry if shouldRetry returns false', async function() {
      let attempts = 0;
      try {
        await withRetry(async () => {
          attempts++;
          throw new Error('Do not retry');
        }, {
          maxRetries: 3,
          shouldRetry: () => false
        });
      } catch (error) {
        expect(error.message).to.equal('Do not retry');
        expect(attempts).to.equal(1);
      }
    });
  });
});
