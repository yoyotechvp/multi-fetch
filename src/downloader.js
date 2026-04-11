import fs from 'fs/promises';
import path from 'path';
import { withRetry } from './retry.js';
import { getFilenameFromUrl, getUniqueFilename, isValidUrl, ensureDirectoryExists } from './utils.js';
import { createRateLimiter } from './rate-limiter.js';

/**
 * Download result
 * @typedef {Object} DownloadResult
 * @property {string} url - The URL that was downloaded
 * @property {string} filename - The filename saved to disk
 * @property {boolean} success - Whether the download was successful
 * @property {string} [error] - Error message if download failed
 * @property {number} [size] - Size of the downloaded file in bytes
 * @property {number} [downloadedBytes] - Total bytes downloaded (including resumed)
 * @property {boolean} [resumed] - Whether the download was resumed from a partial file
 */

/**
 * Check if a partial file exists and return its size
 * @param {string} filePath - Path to the file
 * @returns {Promise<number>} Size of the existing file in bytes, or 0 if not exists
 */
async function getPartialFileSize(filePath) {
  try {
    const stats = await fs.stat(filePath);
    return stats.size;
  } catch {
    return 0;
  }
}

/**
 * Download a chunk of data with rate limiting
 * @param {ReadableStream} readableStream - The response body stream
 * @param {fs.FileHandle} fileHandle - File handle to write to
 * @param {TokenBucket|null} rateLimiter - Rate limiter instance
 * @param {number} startPosition - Starting position in file for appending
 * @returns {Promise<number>} Total bytes written
 */
async function downloadWithRateLimit(readableStream, fileHandle, rateLimiter, startPosition = 0) {
  const reader = readableStream.getReader();
  let totalBytes = 0;
  let position = startPosition;
  const CHUNK_SIZE = 8192; // 8KB chunks for rate limiting granularity

  try {
    while (true) {
      const { done, value } = await reader.read();
      
      if (done) {
        break;
      }

      // Apply rate limiting if configured
      if (rateLimiter && value.length > 0) {
        await rateLimiter.throttle(value.length);
      }

      // Write chunk to file
      await fileHandle.write(value, 0, value.length, position);
      position += value.length;
      totalBytes += value.length;
    }
  } finally {
    reader.releaseLock();
  }

  return totalBytes;
}

/**
 * Download a single file from a URL with retry logic, resume support, and rate limiting
 * @param {string} url - The URL to download
 * @param {string} outputDir - Directory to save the downloaded file
 * @param {Object} options - Download options
 * @param {number} options.retries - Maximum number of retry attempts
 * @param {number} options.limitRate - Rate limit in KB/s
 * @param {boolean} options.resume - Whether to enable resume capability
 * @returns {Promise<DownloadResult>} Download result
 */
export async function downloadFile(url, outputDir, options = {}) {
  const { retries = 3, limitRate = 0, resume = true } = options;
  
  const result = {
    url,
    filename: '',
    success: false,
    error: undefined,
    size: undefined,
    downloadedBytes: 0,
    resumed: false
  };

  let fileHandle = null;
  let outputPath = '';
  let tempPath = '';

  try {
    // Validate URL format
    if (!isValidUrl(url)) {
      throw new Error('Invalid URL format');
    }

    // Get filename from URL and ensure it's unique
    const filename = getFilenameFromUrl(url);
    const uniqueFilename = await getUniqueFilename(outputDir, filename);
    outputPath = path.join(outputDir, uniqueFilename);
    
    // Use .part file for incomplete downloads
    tempPath = resume ? `${outputPath}.part` : outputPath;

    result.filename = uniqueFilename;

    // Check for existing partial download
    let startByte = 0;
    if (resume) {
      startByte = await getPartialFileSize(tempPath);
      if (startByte > 0) {
        result.resumed = true;
        result.downloadedBytes = startByte;
      }
    }

    // Create rate limiter if specified
    const rateLimiter = createRateLimiter(limitRate);

    // Download with retry logic
    await withRetry(async () => {
      const requestHeaders = {};
      
      // Add Range header if we have partial content and want to resume
      if (resume && startByte > 0) {
        requestHeaders['Range'] = `bytes=${startByte}-`;
      }

      // Use a connection timeout controller
      const controller = new AbortController();
      const connectionTimeout = setTimeout(() => controller.abort(), 30000); // 30s connection timeout
      
      let response;
      try {
        response = await fetch(url, {
          signal: controller.signal,
          headers: requestHeaders
        });
      } finally {
        clearTimeout(connectionTimeout);
      }

      // Handle different response scenarios
      if (response.status === 206) {
        // Partial content - resume is supported
        if (!resume || startByte === 0) {
          // Unexpected 206 when we didn't request range
          throw new Error('Server returned partial content unexpectedly');
        }
      } else if (response.status === 200) {
        // Full content - check if we expected resume
        if (resume && startByte > 0) {
          // Server doesn't support Range, restart download
          startByte = 0;
          result.resumed = false;
          result.downloadedBytes = 0;
        }
      } else if (!response.ok) {
        const error = new Error(`HTTP error! Status: ${response.status}`);
        error.status = response.status;
        throw error;
      }

      // Open file for writing (append if resuming, truncate otherwise)
      const flags = startByte > 0 ? 'a' : 'w';
      fileHandle = await fs.open(tempPath, flags);

      // Download with rate limiting
      const bytesDownloaded = await downloadWithRateLimit(
        response.body,
        fileHandle,
        rateLimiter,
        startByte
      );

      result.downloadedBytes += bytesDownloaded;

      // Close file handle
      await fileHandle.close();
      fileHandle = null;

      // Move completed download from .part to final location
      if (resume) {
        await fs.rename(tempPath, outputPath);
      }

      // Get final file size
      const stats = await fs.stat(outputPath);
      result.size = stats.size;
    }, { maxRetries: retries });

    result.success = true;
  } catch (error) {
    result.error = error.message;
    
    // Cleanup on failure if not resuming
    if (!resume && outputPath) {
      try {
        await fs.unlink(outputPath);
      } catch {
        // Ignore cleanup errors
      }
    }
  } finally {
    // Ensure file handle is closed
    if (fileHandle) {
      try {
        await fileHandle.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  return result;
}

/**
 * Task queue for concurrent downloads
 */
class TaskQueue {
  /**
   * Create a new task queue
   * @param {number} concurrency - Maximum number of concurrent tasks
   */
  constructor(concurrency) {
    this.concurrency = concurrency;
    this.running = 0;
    this.queue = [];
    this.results = [];
    this.onProgress = null;
  }

  /**
   * Add a task to the queue
   * @param {Function} task - The task to execute (should return a Promise)
   */
  addTask(task) {
    this.queue.push(task);
  }

  /**
   * Execute all tasks in the queue
   * @returns {Promise<DownloadResult[]>} Array of download results
   */
  async execute() {
    return new Promise((resolve) => {
      const processNext = () => {
        // If we've reached concurrency limit or queue is empty, return
        if (this.running >= this.concurrency || this.queue.length === 0) {
          // If all tasks are complete, resolve the promise
          if (this.running === 0 && this.queue.length === 0) {
            resolve(this.results);
          }
          return;
        }

        // Get next task from queue
        const task = this.queue.shift();
        this.running++;

        // Execute the task
        task()
          .then((result) => {
            this.results.push(result);
            if (this.onProgress) {
              this.onProgress(result);
            }
          })
          .catch((error) => {
            // This should not happen as tasks should handle their own errors
            console.error('Unexpected task error:', error);
          })
          .finally(() => {
            this.running--;
            processNext();
          });

        // Process next task immediately (concurrent execution)
        processNext();
      };

      // Start processing
      processNext();
    });
  }
}

/**
 * Download multiple files concurrently
 * @param {string[]} urls - Array of URLs to download
 * @param {string} outputDir - Directory to save downloaded files
 * @param {Object} options - Download options
 * @param {number} options.concurrency - Maximum number of concurrent downloads
 * @param {number} options.retries - Maximum number of retry attempts per download
 * @param {number} options.limitRate - Rate limit in KB/s
 * @param {boolean} options.resume - Whether to enable resume capability
 * @param {Function} options.onProgress - Callback for progress updates
 * @returns {Promise<DownloadResult[]>} Array of download results
 */
export async function downloadMultipleFiles(urls, outputDir, options = {}) {
  const { 
    concurrency = 5, 
    retries = 3, 
    limitRate = 0,
    resume = true,
    onProgress = null 
  } = options;

  // Ensure output directory exists
  await ensureDirectoryExists(outputDir);

  // Create task queue
  const taskQueue = new TaskQueue(concurrency);
  taskQueue.onProgress = onProgress;

  // Add download tasks to queue
  urls.forEach((url) => {
    taskQueue.addTask(() => downloadFile(url, outputDir, { retries, limitRate, resume }));
  });

  // Execute all tasks
  return taskQueue.execute();
}
