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
