/**
 * 下载器核心模块
 * 协调并发队列、重试机制和进度显示，执行实际的下载任务
 *
 * 设计决策：
 * 1. 将下载逻辑与 CLI 分离，便于测试和复用
 * 2. 使用 AbortController 支持请求取消和超时
 * 3. 通过事件机制解耦进度更新和业务逻辑
 * 4. 支持流式下载，避免大文件占用过多内存
 * 5. 使用锁机制避免并发文件名冲突
 */

import { createWriteStream } from 'fs';
import { mkdir, stat } from 'fs/promises';
import { dirname, join, basename, extname } from 'path';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';

import { ConcurrentQueue } from './queue.js';
import { withRetry, createRetryConfig, type RetryResult } from './retry.js';
import { ProgressDisplay } from './progress.js';
import {
  extractFilename,
  parseUrlList,
  ensureDir,
  generateTaskId,
  formatFileSize,
} from './utils.js';

import type {
  CliOptions,
  DownloadResult,
  DownloadConfig,
  DownloadTask,
} from './types.js';

/**
 * 文件名生成锁
 * 防止并发情况下生成重复的文件名
 */
class FilenameLock {
  private lockedFiles = new Set<string>();
  private queue: Array<() => void> = [];

  /**
   * 获取唯一的文件路径
   */
  async acquire(basePath: string): Promise<string> {
    // 等待直到文件未被锁定
    while (this.lockedFiles.has(basePath)) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }

    // 锁定文件
    this.lockedFiles.add(basePath);

    // 检查文件是否已存在，如果存在则生成新名称
    const uniquePath = await this.generateUniquePath(basePath);

    // 如果生成了不同的路径，锁定新路径
    if (uniquePath !== basePath) {
      this.lockedFiles.delete(basePath);
      this.lockedFiles.add(uniquePath);
    }

    return uniquePath;
  }

  /**
   * 释放文件锁定
   */
  release(filePath: string): void {
    this.lockedFiles.delete(filePath);
    // 唤醒等待的队列
    const next = this.queue.shift();
    if (next) next();
  }

  /**
   * 生成唯一的文件路径
   */
  private async generateUniquePath(filePath: string): Promise<string> {
    try {
      await stat(filePath);
      // 文件存在，需要生成新名称
    } catch {
      // 文件不存在，可以使用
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
      try {
        await stat(newPath);
        // 文件存在，继续尝试
      } catch {
        // 文件不存在，可以使用
        return newPath;
      }
    } while (counter < 1000);

    // 如果尝试次数过多，使用时间戳
    return join(dir, `${name}-${Date.now()}${ext}`);
  }
}

/**
 * 下载器类
 * 管理整个下载流程
 */
export class Downloader {
  private queue: ConcurrentQueue<DownloadResult>;
  private progress: ProgressDisplay;
  private config: DownloadConfig;
  private results: DownloadResult[] = [];
  private tasks = new Map<string, DownloadTask>();
  private filenameLock = new FilenameLock();

  /**
   * 创建下载器实例
   *
   * @param urls - 要下载的 URL 列表
   * @param options - CLI 选项
   */
  constructor(
    private urls: string[],
    options: CliOptions
  ) {
    // 初始化配置
    this.config = {
      outputDir: options.output,
      timeout: options.timeout,
      retry: createRetryConfig({
        maxRetries: options.retries,
        baseDelay: options.baseDelay,
      }),
    };

    // 初始化并发队列
    this.queue = new ConcurrentQueue<DownloadResult>(options.concurrency);

    // 初始化进度显示
    this.progress = new ProgressDisplay(urls.length);

    // 绑定队列事件
    this.bindQueueEvents();
  }

  /**
   * 绑定队列事件，更新进度显示
   */
  private bindQueueEvents(): void {
    // 任务开始时添加到活动列表
    this.queue.on('task:start', ({ id }) => {
      const task = this.tasks.get(id);
      if (task) {
        const filename = basename(task.outputPath);
        this.progress.addActiveTask(id, filename);
      }
    });

    // 任务完成时更新进度
    this.queue.on('task:complete', ({ id }) => {
      const result = this.results.find((r) => r.url === this.tasks.get(id)?.url);
      if (result) {
        this.progress.completeTask(id, result.success, result.size);
      }
    });

    // 任务失败时更新进度
    this.queue.on('task:error', ({ id }) => {
      this.progress.completeTask(id, false);
    });

    // 队列状态更新时更新总体进度
    this.queue.on('queue:update', (status) => {
      this.progress.updateTotal({
        total: this.urls.length,
        completed: status.completed,
        failed: status.failed,
        active: status.active,
        pending: status.pending,
      });
    });
  }

  /**
   * 执行下载
   *
   * @returns 所有下载结果
   */
  async download(): Promise<DownloadResult[]> {
    // 确保输出目录存在
    await ensureDir(this.config.outputDir);

    // 启动队列
    this.queue.start();

    // 预生成所有文件名（避免并发冲突）
    const fileMappings = await this.generateAllFilenames();

    // 添加所有下载任务
    for (const url of this.urls) {
      const id = generateTaskId();
      const outputPath = fileMappings.get(url);

      if (!outputPath) {
        console.warn(`Skipping ${url}: failed to generate output path`);
        continue;
      }

      const task: DownloadTask = {
        id,
        url,
        outputPath,
        retryCount: 0,
        status: 'pending',
      };

      this.tasks.set(id, task);

      // 添加任务到队列
      this.queue.add(id, () => this.executeDownload(task));
    }

    // 等待所有任务完成
    await this.queue.onIdle();

    // 停止进度显示
    this.progress.stop();

    return this.results;
  }

  /**
   * 预生成所有文件名
   * 避免并发情况下的文件名冲突
   */
  private async generateAllFilenames(): Promise<Map<string, string>> {
    const mappings = new Map<string, string>();
    const usedNames = new Set<string>();

    for (const url of this.urls) {
      const baseFilename = extractFilename(url);
      let filename = baseFilename;
      let counter = 1;

      // 确保文件名唯一
      while (usedNames.has(filename)) {
        const ext = extname(baseFilename);
        const name = basename(baseFilename, ext);
        filename = `${name} (${counter})${ext}`;
        counter++;
      }

      usedNames.add(filename);
      mappings.set(url, join(this.config.outputDir, filename));
    }

    return mappings;
  }

  /**
   * 执行单个下载任务
   * 包含重试逻辑和错误处理
   *
   * @param task - 下载任务
   * @returns 下载结果
   */
  private async executeDownload(task: DownloadTask): Promise<DownloadResult> {
    task.status = 'downloading';

    const retryResult = await withRetry(
      () => this.performDownload(task),
      this.config.retry,
      (attempt, error, delay) => {
        // 重试回调：记录重试信息
        console.log(
          `⏳ Retrying ${basename(task.outputPath)} (attempt ${attempt}/${this.config.retry.maxRetries}) after ${delay}ms: ${error.message}`
        );
      }
    );

    const result: DownloadResult = retryResult.success
      ? {
          url: task.url,
          success: true,
          filePath: task.outputPath,
          size: retryResult.result?.size,
          attempts: retryResult.attempts,
        }
      : {
          url: task.url,
          success: false,
          error: retryResult.lastError?.message || 'Unknown error',
          attempts: retryResult.attempts,
        };

    this.results.push(result);
    this.progress.addResult(result);
    return result;
  }

  /**
   * 执行实际的 HTTP 下载
   *
   * @param task - 下载任务
   * @returns 下载结果（包含文件大小）
   */
  private async performDownload(
    task: DownloadTask
  ): Promise<{ size: number }> {
    // 创建 AbortController 用于超时控制
    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, this.config.timeout);

    try {
      // 发送 HTTP 请求
      const response = await fetch(task.url, {
        signal: controller.signal,
        headers: {
          // 设置 User-Agent，某些服务器需要
          'User-Agent': 'multi-fetch/1.0.0',
        },
      });

      // 检查响应状态
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      // 获取文件大小（如果服务器提供）
      const contentLength = response.headers.get('content-length');
      const totalSize = contentLength ? parseInt(contentLength, 10) : 0;

      // 确保目录存在
      await mkdir(dirname(task.outputPath), { recursive: true });

      // 流式下载并保存文件
      let downloadedSize = 0;

      if (response.body) {
        // 创建可读流
        const nodeStream = Readable.fromWeb(response.body as any);

        // 创建文件写入流
        const fileStream = createWriteStream(task.outputPath);

        // 监听数据进度
        nodeStream.on('data', (chunk: Buffer) => {
          downloadedSize += chunk.length;

          // 更新进度
          if (totalSize > 0) {
            const percent = Math.round((downloadedSize / totalSize) * 100);
            this.progress.updateTaskProgress(
              task.id,
              percent,
              downloadedSize,
              totalSize
            );
          } else {
            // 未知总大小时，只显示已下载大小
            this.progress.updateTaskProgress(task.id, 0, downloadedSize, 0);
          }
        });

        // 使用 pipeline 确保流正确关闭
        await pipeline(nodeStream, fileStream);
      }

      // 返回成功结果
      return { size: downloadedSize || totalSize };
    } catch (error) {
      // 处理超时错误
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`Timeout after ${this.config.timeout}ms`);
      }

      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }
}

/**
 * 从文件读取 URL 列表并下载
 *
 * @param filePath - URL 列表文件路径
 * @param options - CLI 选项
 * @returns 下载结果
 */
export async function downloadFromFile(
  filePath: string,
  options: CliOptions
): Promise<DownloadResult[]> {
  const { readFile } = await import('fs/promises');

  // 读取文件内容
  const content = await readFile(filePath, 'utf-8');

  // 解析 URL 列表
  const urls = parseUrlList(content);

  if (urls.length === 0) {
    throw new Error('No valid URLs found in file');
  }

  console.log(`Found ${urls.length} URLs to download`);

  // 创建下载器并执行下载
  const downloader = new Downloader(urls, options);
  return downloader.download();
}
