/**
 * 工具函数模块
 * 提供 URL 解析、文件名生成、文件系统操作等通用功能
 */

import { createWriteStream } from 'fs';
import { mkdir, access } from 'fs/promises';
import { dirname, basename, extname, join } from 'path';
import { pipeline } from 'stream/promises';

/**
 * 从 URL 中提取文件名
 * 
 * 策略：
 * 1. 优先从 URL pathname 中提取文件名
 * 2. 如果 pathname 为空或只有斜杠，使用 hostname 作为文件名
 * 3. 如果没有扩展名，尝试从 Content-Type 推断
 * 4. 如果都无法获取，使用 'download' 作为默认名
 * 
 * @param url - 下载 URL
 * @param contentType - HTTP Content-Type 头（可选）
 * @returns 提取的文件名
 */
export function extractFilename(url: string, contentType?: string): string {
  try {
    const urlObj = new URL(url);
    let filename = basename(urlObj.pathname) || urlObj.hostname || 'download';
    
    // 清理文件名中的非法字符
    filename = sanitizeFilename(filename);
    
    // 如果没有扩展名，尝试从 Content-Type 推断
    if (!extname(filename) && contentType) {
      const ext = getExtensionFromContentType(contentType);
      if (ext) {
        filename = `${filename}.${ext}`;
      }
    }
    
    return filename || 'download';
  } catch {
    // URL 解析失败时返回默认文件名
    return 'download';
  }
}

/**
 * 清理文件名中的非法字符
 * Windows 和 Unix 系统对文件名有不同限制
 * 
 * @param filename - 原始文件名
 * @returns 清理后的文件名
 */
export function sanitizeFilename(filename: string): string {
  // 移除或替换非法字符
  // Windows: < > : " / \ | ? *
  // Unix: 主要是 / 和 null 字符
  return filename
    .replace(/[<>:"\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, 255); // 限制最大长度
}

/**
 * 从 Content-Type 推断文件扩展名
 * 
 * @param contentType - MIME 类型
 * @returns 对应的文件扩展名，无法推断时返回 undefined
 */
export function getExtensionFromContentType(contentType: string): string | undefined {
  const mimeToExt: Record<string, string> = {
    'text/html': 'html',
    'text/css': 'css',
    'text/javascript': 'js',
    'application/javascript': 'js',
    'application/json': 'json',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    'application/pdf': 'pdf',
    'application/zip': 'zip',
    'text/plain': 'txt',
    'text/markdown': 'md',
    'application/octet-stream': 'bin',
  };
  
  // 移除 charset 等参数
  const mime = contentType.split(';')[0].trim().toLowerCase();
  return mimeToExt[mime];
}

/**
 * 确保目录存在，不存在则创建
 * 
 * @param dirPath - 目录路径
 */
export async function ensureDir(dirPath: string): Promise<void> {
  try {
    await mkdir(dirPath, { recursive: true });
  } catch (error) {
    // 如果目录已存在，忽略错误
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw error;
    }
  }
}

/**
 * 检查文件是否存在
 * 
 * @param filePath - 文件路径
 * @returns 是否存在
 */
export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * 生成唯一的文件路径
 * 当目标文件已存在时，添加数字后缀避免覆盖
 * 
 * 策略：
 * - file.txt → file (1).txt → file (2).txt
 * 
 * @param filePath - 原始文件路径
 * @returns 唯一的文件路径
 */
export async function generateUniqueFilePath(filePath: string): Promise<string> {
  if (!(await fileExists(filePath))) {
    return filePath;
  }
  
  const dir = dirname(filePath);
  const ext = extname(filePath);
  const name = basename(filePath, ext);
  
  let counter = 1;
  let newPath: string;
  
  do {
    newPath = join(dir, `${name} (${counter})${ext}`);
    counter++;
  } while (await fileExists(newPath));
  
  return newPath;
}

/**
 * 解析 URL 列表文件
 * 每行一个 URL，支持注释（以 # 开头）和空行
 * 
 * @param content - 文件内容
 * @returns 清理后的 URL 数组
 */
export function parseUrlList(content: string): string[] {
  return content
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'))
    .filter(line => {
      // 基本 URL 验证
      try {
        new URL(line);
        return true;
      } catch {
        return false;
      }
    });
}

/**
 * 格式化文件大小为人类可读格式
 * 
 * @param bytes - 字节数
 * @returns 格式化后的字符串，如 "1.5 MB"
 */
export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const k = 1024;
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  
  return `${(bytes / Math.pow(k, i)).toFixed(2)} ${units[i]}`;
}

/**
 * 格式化时间为人类可读格式
 * 
 * @param ms - 毫秒数
 * @returns 格式化后的字符串，如 "1m 30s"
 */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  
  if (hours > 0) {
    return `${hours}h ${minutes % 60}m ${seconds % 60}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds % 60}s`;
  }
  return `${seconds}s`;
}

/**
 * 将响应流写入文件
 * 
 * @param response - fetch 响应对象
 * @param filePath - 目标文件路径
 * @returns 写入的字节数
 */
export async function writeResponseToFile(
  response: globalThis.Response,
  filePath: string
): Promise<number> {
  // 确保目录存在
  await ensureDir(dirname(filePath));
  
  const fileStream = createWriteStream(filePath);
  
  if (!response.body) {
    throw new Error('Response body is null');
  }
  
  // 使用 pipeline 确保流正确关闭
  await pipeline(response.body as unknown as NodeJS.ReadableStream, fileStream);
  
  // 获取文件大小
  const stats = await import('fs/promises').then(fs => fs.stat(filePath));
  return stats.size;
}

/**
 * 生成任务 ID
 * 使用时间戳和随机数确保唯一性
 * 
 * @returns 唯一任务 ID
 */
export function generateTaskId(): string {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}
