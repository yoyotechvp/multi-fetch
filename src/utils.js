import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * Read URLs from a file, one URL per line
 * @param {string} filePath - Path to the file containing URLs
 * @returns {Promise<string[]>} Array of URLs
 */
export async function readUrlsFromFile(filePath) {
  try {
    const content = await fs.readFile(filePath, 'utf-8');
    return content
      .split('\n')
      .map(line => line.trim())
      .filter(line => line && !line.startsWith('#'));
  } catch (error) {
    throw new Error(`Failed to read URLs from file: ${error.message}`);
  }
}

/**
 * Ensure a directory exists, create it if it doesn't
 * @param {string} dirPath - Path to the directory
 */
export async function ensureDirectoryExists(dirPath) {
  try {
    await fs.access(dirPath);
  } catch {
    await fs.mkdir(dirPath, { recursive: true });
  }
}

/**
 * Extract filename from URL
 * @param {string} url - The URL to extract filename from
 * @returns {string} Filename
 */
export function getFilenameFromUrl(url) {
  try {
    const urlObj = new URL(url);
    const pathname = urlObj.pathname;
    const filename = path.basename(pathname);
    return filename || 'download';
  } catch {
    return 'download';
  }
}

/**
 * Generate a unique filename by appending a counter if the file already exists
 * @param {string} dir - Directory path
 * @param {string} filename - Original filename
 * @returns {Promise<string>} Unique filename
 */
export async function getUniqueFilename(dir, filename) {
  const ext = path.extname(filename);
  const baseName = path.basename(filename, ext);
  let counter = 1;
  let uniqueFilename = filename;

  while (true) {
    try {
      await fs.access(path.join(dir, uniqueFilename));
      uniqueFilename = `${baseName}_${counter}${ext}`;
      counter++;
    } catch {
      break;
    }
  }

  return uniqueFilename;
}

/**
 * Validate URL format
 * @param {string} url - URL to validate
 * @returns {boolean} True if URL is valid
 */
export function isValidUrl(url) {
  try {
    new URL(url);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sleep for a specified number of milliseconds
 * @param {number} ms - Milliseconds to sleep
 * @returns {Promise<void>}
 */
export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Get the size of an existing file
 * @param {string} filePath - Path to the file
 * @returns {Promise<number>} File size in bytes, or 0 if file doesn't exist
 */
export async function getFileSize(filePath) {
  try {
    const stats = await fs.stat(filePath);
    return stats.size;
  } catch {
    return 0;
  }
}

/**
 * Check if a file exists
 * @param {string} filePath - Path to the file
 * @returns {Promise<boolean>} True if file exists
 */
export async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Rate limiter using Token Bucket algorithm
 */
export class RateLimiter {
  /**
   * Create a new rate limiter
   * @param {number} bytesPerSecond - Maximum bytes per second (0 = unlimited)
   */
  constructor(bytesPerSecond = 0) {
    this.bytesPerSecond = bytesPerSecond;
    this.tokens = bytesPerSecond;
    this.lastRefillTime = Date.now();
    this.maxTokens = bytesPerSecond;
  }

  /**
   * Refill tokens based on elapsed time
   */
  refill() {
    if (this.bytesPerSecond === 0) return;

    const now = Date.now();
    const elapsed = (now - this.lastRefillTime) / 1000;
    const tokensToAdd = elapsed * this.bytesPerSecond;
    
    this.tokens = Math.min(this.maxTokens, this.tokens + tokensToAdd);
    this.lastRefillTime = now;
  }

  /**
   * Consume tokens for a given number of bytes
   * Returns the time to wait in milliseconds if not enough tokens
   * @param {number} bytes - Number of bytes to consume
   * @returns {number} Milliseconds to wait (0 if no wait needed)
   */
  consume(bytes) {
    if (this.bytesPerSecond === 0) return 0;

    this.refill();

    if (this.tokens >= bytes) {
      this.tokens -= bytes;
      return 0;
    }

    const tokensNeeded = bytes - this.tokens;
    const waitTime = (tokensNeeded / this.bytesPerSecond) * 1000;
    
    return Math.ceil(waitTime);
  }

  /**
   * Wait for enough tokens to be available
   * @param {number} bytes - Number of bytes to consume
   * @returns {Promise<void>}
   */
  async waitForTokens(bytes) {
    const waitTime = this.consume(bytes);
    if (waitTime > 0) {
      await sleep(waitTime);
      this.tokens = Math.max(0, this.tokens - bytes);
    }
  }
}
