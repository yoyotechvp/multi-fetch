import { sleep } from './utils.js';

/**
 * Retry configuration
 * @typedef {Object} RetryConfig
 * @property {number} maxRetries - Maximum number of retry attempts
 * @property {number} baseDelay - Base delay in milliseconds for exponential backoff
 * @property {Function} shouldRetry - Function to determine if retry should be attempted
 */

/**
 * Default retry configuration
 * @type {RetryConfig}
 */
const DEFAULT_RETRY_CONFIG = {
  maxRetries: 3,
  baseDelay: 500,
  shouldRetry: (error) => {
    // Retry on network errors and 5xx status codes
    return error.name === 'FetchError' || 
           (error.status && error.status >= 500 && error.status < 600);
  }
};

/**
 * Execute a function with retry logic and exponential backoff
 * @param {Function} fn - The function to execute (should return a Promise)
 * @param {RetryConfig} config - Retry configuration
 * @returns {Promise<any>} Result of the function
 */
export async function withRetry(fn, config = {}) {
  const { maxRetries, baseDelay, shouldRetry } = {
    ...DEFAULT_RETRY_CONFIG,
    ...config
  };

  let attempt = 0;
  
  while (true) {
    try {
      return await fn();
    } catch (error) {
      attempt++;
      
      // Check if we should retry
      if (attempt > maxRetries || !shouldRetry(error)) {
        throw error;
      }
      
      // Calculate exponential backoff delay: 2^(attempt-1) * baseDelay
      const delay = Math.pow(2, attempt - 1) * baseDelay;
      
      // Wait before retrying
      await sleep(delay);
    }
  }
}
