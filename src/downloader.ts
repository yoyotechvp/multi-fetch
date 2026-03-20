/**
 * 下载器核心模块
 * 实现并发下载调度和进度管理
 * 
 * 设计决策：
 * - 使用自定义并发队列而非 p-limit，以便更好地控制任务调度和状态追踪
 * - 采用 cli-progress 实现进度条显示
 * - 支持可配置的超时、重试和命名策略
 */

import fs from 'fs';
import cliProgress from 'cli-progress';
import { 
  DownloadResult, 
  getFilenameFromUrl, 
  resolveFilePath, 
  ensureDir, 
  isValidUrl 
} from './utils.js';
import { withRetry } from './retry.js';

/**
 * 下载器配置选项
 */
export interface DownloaderOptions {
  concurrency: number;
  outputDir: string;
  maxRetries: number;
  baseDelay: number;
  timeout: number;
  namingStrategy: 'rename' | 'overwrite';
}

/**
 * 默认下载器配置
 */
const DEFAULT_OPTIONS: DownloaderOptions = {
  concurrency: 5,
  outputDir: './downloads',
  maxRetries: 3,
  baseDelay: 500,
  timeout: 30000,
  namingStrategy: 'rename'
};

/**
 * 并发队列类
 * 
 * 实现原理：
 * - 使用计数器跟踪正在运行的任务数量
 * - 当达到并发限制时，新任务进入等待队列
 * - 任务完成后，从队列中取出下一个任务执行
 * 
 * 为什么不用 p-limit：
 * - 需要实时获取正在运行的任务数量（用于进度显示）
 * - 更灵活地控制任务调度逻辑
 * - 减少外部依赖
 */
class ConcurrencyQueue {
  private running: number = 0;
  private queue: Array<() => void> = [];
  
  constructor(private concurrency: number) {}
  
  /**
   * 执行任务（受并发限制）
   * @param task - 要执行的异步任务
   * @returns 任务执行结果
   */
  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.running >= this.concurrency) {
      await new Promise<void>(resolve => this.queue.push(resolve));
    }
    
    this.running++;
    
    try {
      return await task();
    } finally {
      this.running--;
      const next = this.queue.shift();
      if (next) {
        next();
      }
    }
  }
  
  /**
   * 获取当前运行中的任务数
   */
  getRunningCount(): number {
    return this.running;
  }
}

/**
 * 下载器类
 * 负责协调所有下载任务
 */
export class Downloader {
  private options: DownloaderOptions;
  private results: DownloadResult[] = [];
  private progressBar: cliProgress.MultiBar;
  private mainBar: cliProgress.SingleBar;
  private queue: ConcurrencyQueue;
  private completed: number = 0;
  private failed: number = 0;
  private total: number = 0;

  constructor(options: Partial<DownloaderOptions> = {}) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.queue = new ConcurrencyQueue(this.options.concurrency);
    this.progressBar = new cliProgress.MultiBar({
      clearOnComplete: false,
      hideCursor: true,
      format: ' {bar} | {percentage}% | {value}/{total} | Running: {running} | Failed: {failed}'
    });
    this.mainBar = this.progressBar.create(0, 0, {
      running: 0,
      failed: 0
    });
  }

  /**
   * 下载所有 URL
   * @param urls - URL 列表
   * @returns 下载结果数组
   */
  async downloadAll(urls: string[]): Promise<DownloadResult[]> {
    const validUrls = urls.filter(url => {
      if (!isValidUrl(url)) {
        console.log(`Invalid URL skipped: ${url}`);
        return false;
      }
      return true;
    });

    this.total = validUrls.length;
    this.mainBar.setTotal(this.total);
    this.results = [];
    this.completed = 0;
    this.failed = 0;

    ensureDir(this.options.outputDir);

    const tasks = validUrls.map(url => this.downloadWithQueue(url));
    await Promise.all(tasks);

    this.progressBar.stop();

    return this.results;
  }

  /**
   * 通过并发队列下载单个 URL
   */
  private async downloadWithQueue(url: string): Promise<void> {
    await this.queue.run(() => this.downloadSingle(url));
  }

  /**
   * 下载单个文件
   * 包含重试逻辑和结果记录
   */
  private async downloadSingle(url: string): Promise<void> {
    const filename = getFilenameFromUrl(url);
    const filePath = resolveFilePath(
      this.options.outputDir, 
      filename, 
      this.options.namingStrategy
    );

    const retryResult = await withRetry(
      () => this.fetchAndSave(url, filePath),
      {
        maxRetries: this.options.maxRetries,
        baseDelay: this.options.baseDelay
      }
    );

    const result: DownloadResult = {
      url,
      success: retryResult.result !== null,
      filePath: retryResult.result ? filePath : undefined,
      error: retryResult.lastError?.message,
      retries: retryResult.attempts - 1
    };

    this.results.push(result);
    
    if (result.success) {
      this.completed++;
    } else {
      this.failed++;
    }

    this.mainBar.increment(1, {
      running: this.queue.getRunningCount(),
      failed: this.failed
    });
  }

  /**
   * 执行实际的 HTTP 请求并保存文件
   * @param url - 下载地址
   * @param filePath - 保存路径
   * @returns 保存的文件路径
   */
  private async fetchAndSave(url: string, filePath: string): Promise<string> {
    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(), 
      this.options.timeout
    );

    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'multi-fetch/1.0.0'
        }
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const buffer = await response.arrayBuffer();
      fs.writeFileSync(filePath, Buffer.from(buffer));

      return filePath;
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error('Request timeout');
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * 打印下载摘要
   * 包括成功/失败数量和失败列表
   */
  printSummary(): void {
    const successCount = this.results.filter(r => r.success).length;
    const failCount = this.results.filter(r => !r.success).length;

    console.log('\n' + '='.repeat(50));
    console.log('Download Summary');
    console.log('='.repeat(50));
    console.log(`Total:      ${this.total}`);
    console.log(`Success:    ${successCount}`);
    console.log(`Failed:     ${failCount}`);
    console.log(`Output Dir: ${this.options.outputDir}`);

    if (failCount > 0) {
      console.log('\nFailed URLs:');
      this.results
        .filter(r => !r.success)
        .forEach(r => {
          console.log(`  - ${r.url}`);
          console.log(`    Error: ${r.error}`);
        });
    }
    console.log('='.repeat(50));
  }
}
