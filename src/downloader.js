import fs from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import http from 'http';
import https from 'https';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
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
 * Create a rate-limited transform stream
 * @param {number} limitRate - Maximum download rate in KB/s
 * @returns {Transform} Rate-limited transform stream
 */
function createRateLimitStream(limitRate) {
  if (limitRate <= 0) {
    return null;
  }

  let tokens = 0;
  const capacity = limitRate * 1024; // Convert KB/s to bytes/s
  const refillRate = capacity / 1000; // Refill per millisecond
  let lastRefill = Date.now();

  return new Transform({
    transform(chunk, encoding, callback) {
      const processChunk = async () => {
        try {
          // Refill tokens
          const now = Date.now();
          const elapsed = now - lastRefill;
          tokens = Math.min(capacity, tokens + elapsed * refillRate);
          lastRefill = now;

          // Wait if not enough tokens
          const chunkSize = chunk.length;
          if (tokens < chunkSize) {
            const waitTime = Math.ceil((chunkSize - tokens) / refillRate);
            await new Promise(resolve => setTimeout(resolve, waitTime));
            // Refill after waiting
            const newNow = Date.now();
            const newElapsed = newNow - lastRefill;
            tokens = Math.min(capacity, tokens + newElapsed * refillRate);
            lastRefill = newNow;
          }
          tokens -= chunkSize;

          callback(null, chunk);
        } catch (error) {
          callback(error);
        }
      };

      processChunk();
    }
  });
}

/**
 * Download a single file from a URL with retry logic
 * @param {string} url - The URL to download
 * @param {string} outputDir - Directory to save the downloaded file
 * @param {number} retries - Maximum number of retry attempts
 * @param {number} limitRate - Maximum download rate in KB/s
 * @returns {Promise<DownloadResult>} Download result
 */
export async function downloadFile(url, outputDir, retries = 3, limitRate = 0) {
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

    // Get filename from URL
    const filename = getFilenameFromUrl(url);
    const outputPath = path.join(outputDir, filename);

    // Check if file already exists and get its size
    let fileSize = 0;
    let fileExists = false;
    try {
      const stats = await fsPromises.stat(outputPath);
      fileExists = true;
      fileSize = stats.size;
      console.log(`[DEBUG] File exists: ${outputPath}, size: ${fileSize} bytes`);
    } catch (err) {
      // File doesn't exist, continue with new download
      console.log(`[DEBUG] File doesn't exist: ${outputPath}`);
    }

    // If file doesn't exist, get a unique filename to avoid conflicts
    let finalFilename = filename;
    let finalOutputPath = outputPath;
    if (!fileExists) {
      finalFilename = await getUniqueFilename(outputDir, filename);
      finalOutputPath = path.join(outputDir, finalFilename);
    }
    result.filename = finalFilename;

    // Parse URL
    const parsedUrl = new URL(url);
    const protocol = parsedUrl.protocol === 'https:' ? https : http;

    // Download with retry logic
    await withRetry(async () => {
      // Prepare headers for range request if file exists
      const headers = {};
      if (fileExists && fileSize > 0) {
        headers.Range = `bytes=${fileSize}-`;
        console.log(`[DEBUG] Sending Range header: bytes=${fileSize}-`);
      } else {
        console.log(`[DEBUG] No Range header (fileExists: ${fileExists}, fileSize: ${fileSize})`);
      }

      // Create HTTP request
      const options = {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port,
        path: parsedUrl.pathname + parsedUrl.search,
        method: 'GET',
        headers
      };

      // Promise-based HTTP request
      await new Promise((resolve, reject) => {
        const req = protocol.request(options, async (res) => {
          console.log(`[DEBUG] Received response status: ${res.statusCode}`);
          console.log(`[DEBUG] Response headers:`, res.headers);
          
          // Handle response status
          if (res.statusCode === 416) {
            // Range not satisfiable, file is complete
            console.log(`[DEBUG] Range not satisfiable, file is complete`);
            result.size = fileSize;
            resolve();
            return;
          } else if (res.statusCode !== 200 && res.statusCode !== 206) {
            reject(new Error(`HTTP error! Status: ${res.statusCode}`));
            return;
          }

          // If server doesn't support range requests, start over
          if (res.statusCode !== 206 && fileExists) {
            fileExists = false;
            fileSize = 0;
            // Create new request without range header
            const newOptions = {
              hostname: parsedUrl.hostname,
              port: parsedUrl.port,
              path: parsedUrl.pathname + parsedUrl.search,
              method: 'GET'
            };
            protocol.request(newOptions, (newRes) => {
              if (newRes.statusCode !== 200) {
                reject(new Error(`HTTP error! Status: ${newRes.statusCode}`));
                return;
              }
              processResponse(newRes);
            }).on('error', reject).end();
          } else {
            processResponse(res);
          }

          async function processResponse(res) {
            try {
              // Create file stream with append mode if resuming
              const writeStream = fs.createWriteStream(finalOutputPath, {
                flags: fileExists ? 'a' : 'w'
              });

              // Create rate limit stream if needed
              const rateLimitStream = limitRate > 0 ? createRateLimitStream(limitRate) : null;

              // Use pipeline for proper backpressure handling
              if (rateLimitStream) {
                await pipeline(res, rateLimitStream, writeStream);
              } else {
                await pipeline(res, writeStream);
              }

              // Calculate final file size
                const finalStats = await fsPromises.stat(finalOutputPath);
                result.size = finalStats.size;
              resolve();
            } catch (error) {
              reject(error);
            }
          }
        });

        req.on('error', reject);
        req.setTimeout(30000, () => {
          req.destroy(new Error('Request timeout'));
        });
        req.end();
      });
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
 * @param {number} options.limitRate - Maximum download rate in KB/s
 * @param {Function} options.onProgress - Callback for progress updates
 * @returns {Promise<DownloadResult[]>} Array of download results
 */
export async function downloadMultipleFiles(urls, outputDir, options = {}) {
  const { concurrency = 5, retries = 3, limitRate = 0, onProgress = null } = options;

  // Ensure output directory exists
  await ensureDirectoryExists(outputDir);

  // Create task queue
  const taskQueue = new TaskQueue(concurrency);
  taskQueue.onProgress = onProgress;

  // Add download tasks to queue
  urls.forEach((url) => {
    taskQueue.addTask(() => downloadFile(url, outputDir, retries, limitRate));
  });

  // Execute all tasks
  return taskQueue.execute();
}
