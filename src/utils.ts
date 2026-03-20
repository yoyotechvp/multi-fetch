/**
 * 工具函数模块
 * 提供文件操作、URL 处理等通用功能
 */

import fs from 'fs';
import path from 'path';

/**
 * 下载结果接口
 * 记录每个 URL 的下载状态和详细信息
 */
export interface DownloadResult {
  url: string;
  success: boolean;
  filePath?: string;
  error?: string;
  retries: number;
}

/**
 * 从文件读取 URL 列表
 * 支持空行和 # 开头的注释行
 * @param filePath - 包含 URL 的文件路径
 * @returns URL 字符串数组
 */
export function readUrlsFromFile(filePath: string): string[] {
  const content = fs.readFileSync(filePath, 'utf-8');
  const urls = content
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith('#'));
  
  return urls;
}

/**
 * 从 URL 提取文件名
 * 如果 URL 路径中没有文件名，则生成时间戳文件名
 * @param url - 目标 URL
 * @returns 提取或生成的文件名
 */
export function getFilenameFromUrl(url: string): string {
  try {
    const urlObj = new URL(url);
    let filename = path.basename(urlObj.pathname);
    
    if (!filename || filename === '/') {
      filename = 'download_' + Date.now();
    }
    
    return filename;
  } catch {
    return 'download_' + Date.now();
  }
}

/**
 * 解析最终文件路径
 * 处理文件名冲突，支持重命名或覆盖策略
 * 
 * 策略说明：
 * - rename: 当文件存在时，自动添加序号后缀 (file_1.txt, file_2.txt, ...)
 * - overwrite: 直接覆盖已存在的文件
 * 
 * @param outputDir - 输出目录
 * @param filename - 原始文件名
 * @param strategy - 命名策略
 * @returns 最终文件路径
 */
export function resolveFilePath(outputDir: string, filename: string, strategy: 'rename' | 'overwrite' = 'rename'): string {
  const basePath = path.join(outputDir, filename);
  
  if (!fs.existsSync(basePath)) {
    return basePath;
  }
  
  if (strategy === 'overwrite') {
    return basePath;
  }
  
  const ext = path.extname(filename);
  const nameWithoutExt = path.basename(filename, ext);
  let counter = 1;
  let newPath: string;
  
  do {
    newPath = path.join(outputDir, `${nameWithoutExt}_${counter}${ext}`);
    counter++;
  } while (fs.existsSync(newPath));
  
  return newPath;
}

/**
 * 确保目录存在
 * 如果目录不存在则递归创建
 * @param dir - 目录路径
 */
export function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/**
 * 格式化字节数为可读字符串
 * @param bytes - 字节数
 * @returns 格式化后的字符串 (如 "1.5 MB")
 */
export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

/**
 * 异步延迟函数
 * 用于重试机制中的等待
 * @param ms - 延迟毫秒数
 */
export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * 验证 URL 是否有效
 * @param url - 待验证的 URL 字符串
 * @returns 是否为有效的 URL
 */
export function isValidUrl(url: string): boolean {
  try {
    new URL(url);
    return true;
  } catch {
    return false;
  }
}
