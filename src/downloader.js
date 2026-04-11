import fs from 'fs/promises';
import { createWriteStream } from 'fs';
import path from 'path';
import { withRetry } from './retry.js';
import { 
  getFilenameFromUrl, 
  getUniqueFilename, 
  isValidUrl, 
  ensureDirectoryExists,
  getFileSize,
  RateLimiter
} from './utils.js';

/**
 * Download result
 * @typedef {Object} DownloadResult
 * @property {string} url - The URL that was downloaded
 * @property {string} filename - The filename saved to disk
 * @property {boolean} success - Whether the download was successful
 * @property {string} [error] - Error message if download failed
 * @property {number} [size] - Size of the downloaded file in bytes
 * @property {boolean} [resumed] - Whether the download was resumed
 */

async function doDownload(url, outputPath, limitRate, existingSize, result) {
  const headers = {};
  if (existingSize > 0) {
    headers['Range'] = `bytes=${existingSize}-`;
  }

  const response = await fetch(url, {
    headers
  });

  if (response.status === 416) {
    const error = new Error('Range Not Satisfiable');
    error.status = 416;
    throw error;
  }

  if (!response.ok && response.status !== 206) {
    const error = new Error(`HTTP error! Status: ${response.status}`);
    error.status = response.status;
    throw error;
  }

  if (response.status === 206) {
    result.resumed = true;
    const contentRange = response.headers.get('content-range');
    if (contentRange) {
      const match = contentRange.match(/bytes (\d+)-(\d+)\/(\d+)/);
      if (match) {
        const startByte = parseInt(match[1], 10);
        if (startByte !== existingSize) {
          throw new Error(`Range mismatch: expected start at ${existingSize}, got ${startByte}`);
        }
      }
    }
  }

  const startOffset = response.status === 206 ? existingSize : 0;
  await downloadWithRateLimit(response, outputPath, limitRate, startOffset);
  result.size = await getFileSize(outputPath);
}

/**
 * Download a single file from a URL with retry logic, resume support, and rate limiting
 * @param {string} url - The URL to download
 * @param {string} outputDir - Directory to save the downloaded file
 * @param {Object} options - Download options
 * @param {number} options.retries - Maximum number of retry attempts
 * @param {number} options.limitRate - Rate limit in KB/s (0 = unlimited)
 * @param {string} options.expectedFilename - Expected filename for resume (optional)
 * @returns {Promise<DownloadResult>} Download result
 */
export async function downloadFile(url, outputDir, options = {}) {
  const { retries = 3, limitRate = 0, expectedFilename = null } = options;
  
  const result = {
    url,
    filename: '',
    success: false,
    error: undefined,
    size: undefined,
    resumed: false
  };

  try {
    if (!isValidUrl(url)) {
      throw new Error('Invalid URL format');
    }

    const filename = getFilenameFromUrl(url);
    let uniqueFilename = expectedFilename;
    let isResumeAttempt = false;
    
    if (!uniqueFilename) {
      const directPath = path.join(outputDir, filename);
      const directSize = await getFileSize(directPath);
      
      if (directSize > 0) {
        uniqueFilename = filename;
        isResumeAttempt = true;
      } else {
        uniqueFilename = await getUniqueFilename(outputDir, filename);
      }
    } else {
      const existingPath = path.join(outputDir, uniqueFilename);
      const existingSize = await getFileSize(existingPath);
      if (existingSize > 0) {
        isResumeAttempt = true;
      }
    }
    
    const outputPath = path.join(outputDir, uniqueFilename);
    result.filename = uniqueFilename;

    const existingSize = await getFileSize(outputPath);

    try {
      await withRetry(async () => {
        await doDownload(url, outputPath, limitRate, existingSize, result);
      }, { 
        maxRetries: retries,
        shouldRetry: (error) => {
          if (error.status === 416) {
            return false;
          }
          return error.name === 'FetchError' || 
                 (error.status && error.status >= 500 && error.status < 600);
        }
      });
    } catch (error) {
      if (error.status === 416 && isResumeAttempt) {
        const newUniqueFilename = await getUniqueFilename(outputDir, filename);
        const newOutputPath = path.join(outputDir, newUniqueFilename);
        result.filename = newUniqueFilename;
        
        await withRetry(async () => {
          await doDownload(url, newOutputPath, limitRate, 0, result);
        }, { 
          maxRetries: retries,
          shouldRetry: (error) => {
            return error.name === 'FetchError' || 
                   (error.status && error.status >= 500 && error.status < 600);
          }
        });
      } else {
        throw error;
      }
    }

    result.success = true;
  } catch (error) {
    result.error = error.message;
  }

  return result;
}

/**
 * Download content with rate limiting using streaming
 * @param {Response} response - Fetch response object
 * @param {string} outputPath - Path to save the file
 * @param {number} limitRateKB - Rate limit in KB/s (0 = unlimited)
 * @param {number} startOffset - Starting byte offset for append mode
 */
async function downloadWithRateLimit(response, outputPath, limitRateKB, startOffset = 0) {
  const bytesPerSecond = limitRateKB > 0 ? limitRateKB * 1024 : 0;
  const rateLimiter = new RateLimiter(bytesPerSecond);

  if (!response.body) {
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    
    if (startOffset > 0) {
      await fs.appendFile(outputPath, buffer);
    } else {
      await fs.writeFile(outputPath, buffer);
    }
    return;
  }

  const writeFlags = startOffset > 0 ? 'a' : 'w';
  const fileStream = createWriteStream(outputPath, { flags: writeFlags });
  
  const reader = response.body.getReader();
  const CHUNK_SIZE = 64 * 1024;

  try {
    while (true) {
      const { done, value } = await reader.read();
      
      if (done) break;

      const chunk = Buffer.from(value);
      
      if (bytesPerSecond > 0) {
        let offset = 0;
        while (offset < chunk.length) {
          const chunkPart = chunk.slice(offset, Math.min(offset + CHUNK_SIZE, chunk.length));
          await rateLimiter.waitForTokens(chunkPart.length);
          
          await new Promise((resolve, reject) => {
            fileStream.write(chunkPart, (err) => {
              if (err) reject(err);
              else resolve();
            });
          });
          
          offset += CHUNK_SIZE;
        }
      } else {
        await new Promise((resolve, reject) => {
          fileStream.write(chunk, (err) => {
            if (err) reject(err);
            else resolve();
          });
        });
      }
    }
  } finally {
    reader.releaseLock();
    
    await new Promise((resolve) => {
      fileStream.end(resolve);
    });
  }
}

/**
 * Task queue for concurrent downloads
 */
class TaskQueue {
  constructor(concurrency) {
    this.concurrency = concurrency;
    this.running = 0;
    this.queue = [];
    this.results = [];
    this.onProgress = null;
  }

  addTask(task) {
    this.queue.push(task);
  }

  async execute() {
    return new Promise((resolve) => {
      const processNext = () => {
        if (this.running >= this.concurrency || this.queue.length === 0) {
          if (this.running === 0 && this.queue.length === 0) {
            resolve(this.results);
          }
          return;
        }

        const task = this.queue.shift();
        this.running++;

        task()
          .then((result) => {
            this.results.push(result);
            if (this.onProgress) {
              this.onProgress(result);
            }
          })
          .catch((error) => {
            console.error('Unexpected task error:', error);
          })
          .finally(() => {
            this.running--;
            processNext();
          });

        processNext();
      };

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
 * @param {number} options.limitRate - Rate limit in KB/s (0 = unlimited)
 * @param {Function} options.onProgress - Callback for progress updates
 * @returns {Promise<DownloadResult[]>} Array of download results
 */
export async function downloadMultipleFiles(urls, outputDir, options = {}) {
  const { concurrency = 5, retries = 3, limitRate = 0, onProgress = null } = options;

  await ensureDirectoryExists(outputDir);

  const taskQueue = new TaskQueue(concurrency);
  taskQueue.onProgress = onProgress;

  const filenameMap = new Map();

  urls.forEach((url) => {
    taskQueue.addTask(async () => {
      const filename = getFilenameFromUrl(url);
      let expectedFilename = filenameMap.get(url);
      
      const result = await downloadFile(url, outputDir, { 
        retries, 
        limitRate,
        expectedFilename
      });
      
      if (!expectedFilename && result.filename) {
        filenameMap.set(url, result.filename);
      }
      
      return result;
    });
  });

  return taskQueue.execute();
}
