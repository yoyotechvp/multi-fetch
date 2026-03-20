import fs from 'fs/promises';
import path from 'path';
import { withRetry } from './retry.js';
import { getFilenameFromUrl, getUniqueFilename, isValidUrl, ensureDirectoryExists } from './utils.js';

/**
 * Download result
 * @typedef {Object} DownloadResult
 * @property {string} url - The URL that was downloaded
 * @property {string} filename - The filename saved to disk
 * @property {boolean} success - Whether the download was successful
 * @property {string} [error] - Error message if download failed
 * @property {number} [size] - Size of the downloaded file in bytes
 */

/**
 * Download a single file from a URL with retry logic
 * @param {string} url - The URL to download
 * @param {string} outputDir - Directory to save the downloaded file
 * @param {number} retries - Maximum number of retry attempts
 * @returns {Promise<DownloadResult>} Download result
 */
export async function downloadFile(url, outputDir, retries = 3) {
  const result = {
    url,
    filename: '',
    success: false,
    error: undefined,
    size: undefined
  };

  try {
    // Validate URL format
    if (!isValidUrl(url)) {
      throw new Error('Invalid URL format');
    }

    // Get filename from URL and ensure it's unique
    const filename = getFilenameFromUrl(url);
    const uniqueFilename = await getUniqueFilename(outputDir, filename);
    const outputPath = path.join(outputDir, uniqueFilename);

    result.filename = uniqueFilename;

    // Download with retry logic
    await withRetry(async () => {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(30000) // 30 second timeout
      });

      if (!response.ok) {
        const error = new Error(`HTTP error! Status: ${response.status}`);
        error.status = response.status;
        throw error;
      }

      // Convert response to buffer and write to file
      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      await fs.writeFile(outputPath, buffer);
      
      result.size = buffer.length;
    }, { maxRetries: retries });

    result.success = true;
  } catch (error) {
    result.error = error.message;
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
 * @param {Function} options.onProgress - Callback for progress updates
 * @returns {Promise<DownloadResult[]>} Array of download results
 */
export async function downloadMultipleFiles(urls, outputDir, options = {}) {
  const { concurrency = 5, retries = 3, onProgress = null } = options;

  // Ensure output directory exists
  await ensureDirectoryExists(outputDir);

  // Create task queue
  const taskQueue = new TaskQueue(concurrency);
  taskQueue.onProgress = onProgress;

  // Add download tasks to queue
  urls.forEach((url) => {
    taskQueue.addTask(() => downloadFile(url, outputDir, retries));
  });

  // Execute all tasks
  return taskQueue.execute();
}
