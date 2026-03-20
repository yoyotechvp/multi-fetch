/**
 * 进度显示模块
 * 提供 CLI 进度条和状态显示功能
 *
 * 设计决策：
 * 1. 使用 cli-progress 库提供美观的进度条
 * 2. 支持多行显示：总体进度 + 当前活动任务
 * 3. 提供简洁模式，适合 CI/CD 环境
 * 4. 使用 Map 管理活动任务，确保正确清理
 */

import cliProgress from 'cli-progress';
import type { DownloadResult, ProgressInfo } from './types.js';
import { formatFileSize, formatDuration } from './utils.js';

/**
 * 进度显示类
 * 管理所有进度相关的 UI 输出
 */
export class ProgressDisplay {
  /** 多进度条容器 */
  private multibar: cliProgress.MultiBar | null = null;
  /** 总体进度条 */
  private totalBar: cliProgress.SingleBar | null = null;
  /** 活动任务进度条映射 */
  private activeBars = new Map<string, cliProgress.SingleBar>();
  /** 开始时间 */
  private startTime: number;
  /** 是否使用简洁模式 */
  private simpleMode: boolean;
  /** 已完成的任务统计 */
  private results: DownloadResult[] = [];
  /** 是否已停止 */
  private isStopped = false;

  /**
   * 创建进度显示器
   *
   * @param total - 总任务数
   * @param options - 配置选项
   */
  constructor(
    private total: number,
    options: { simple?: boolean } = {}
  ) {
    this.simpleMode = options.simple || false;
    this.startTime = Date.now();

    if (this.simpleMode) {
      console.log(`Starting download of ${total} files...`);
    } else {
      this.initializeProgressBars();
    }
  }

  /**
   * 初始化进度条
   */
  private initializeProgressBars(): void {
    // 创建多进度条容器
    this.multibar = new cliProgress.MultiBar({
      clearOnComplete: false,
      hideCursor: true,
      format: '{bar} {percentage}% | {value}/{total} | {status}',
      barCompleteChar: '█',
      barIncompleteChar: '░',
      stopOnComplete: false,
    });

    // 创建总体进度条
    this.totalBar = this.multibar.create(this.total, 0, {
      status: 'Total Progress',
    });
  }

  /**
   * 更新总体进度
   *
   * @param info - 进度信息
   */
  updateTotal(info: ProgressInfo): void {
    if (this.isStopped) return;

    if (this.simpleMode) {
      // 简洁模式：只在特定节点输出
      const totalProcessed = info.completed + info.failed;
      if (
        totalProcessed % Math.max(1, Math.floor(info.total / 10)) === 0 ||
        totalProcessed === info.total
      ) {
        console.log(
          `Progress: ${info.completed}/${info.total} completed, ` +
            `${info.failed} failed, ${info.active} active`
        );
      }
      return;
    }

    // 更新总体进度条
    if (this.totalBar) {
      this.totalBar.update(info.completed + info.failed, {
        status: `Total: ${info.completed} done, ${info.failed} failed, ${info.active} active`,
      });
    }
  }

  /**
   * 添加活动任务进度条
   *
   * @param id - 任务 ID
   * @param filename - 文件名
   */
  addActiveTask(id: string, filename: string): void {
    if (this.isStopped || this.simpleMode || !this.multibar) return;

    // 如果已存在，先移除
    if (this.activeBars.has(id)) {
      const existingBar = this.activeBars.get(id);
      if (existingBar) {
        this.multibar.remove(existingBar);
      }
    }

    // 截断文件名以适应显示
    const displayName =
      filename.length > 30 ? filename.substring(0, 27) + '...' : filename;

    const bar = this.multibar.create(100, 0, {
      status: `⏳ ${displayName}`,
    });

    this.activeBars.set(id, bar);
  }

  /**
   * 更新任务进度
   *
   * @param id - 任务 ID
   * @param percent - 进度百分比
   * @param transferred - 已传输字节数
   * @param total - 总字节数
   */
  updateTaskProgress(
    id: string,
    percent: number,
    transferred: number,
    total: number
  ): void {
    if (this.isStopped || this.simpleMode) return;

    const bar = this.activeBars.get(id);
    if (bar && this.multibar) {
      const sizeInfo =
        total > 0
          ? `${formatFileSize(transferred)}/${formatFileSize(total)}`
          : formatFileSize(transferred);

      bar.update(percent, {
        status: `⏳ ${sizeInfo}`,
      });
    }
  }

  /**
   * 标记任务完成
   *
   * @param id - 任务 ID
   * @param success - 是否成功
   * @param size - 文件大小
   */
  completeTask(id: string, success: boolean, size?: number): void {
    if (this.isStopped || this.simpleMode || !this.multibar) return;

    const bar = this.activeBars.get(id);
    if (bar) {
      if (success) {
        bar.update(100, {
          status: `✓ ${size ? formatFileSize(size) : 'done'}`,
        });
      } else {
        bar.update(0, {
          status: '✗ failed',
        });
      }

      // 延迟移除进度条，让用户看到完成状态
      setTimeout(() => {
        if (this.multibar && this.activeBars.has(id)) {
          this.multibar.remove(bar);
          this.activeBars.delete(id);
        }
      }, 500);
    }
  }

  /**
   * 记录任务结果
   *
   * @param result - 下载结果
   */
  addResult(result: DownloadResult): void {
    this.results.push(result);
  }

  /**
   * 停止所有进度条并显示最终摘要
   */
  stop(): void {
    if (this.isStopped) return;
    this.isStopped = true;

    const duration = Date.now() - this.startTime;

    if (!this.simpleMode && this.multibar) {
      // 停止所有活动进度条
      for (const [id, bar] of this.activeBars) {
        this.multibar.remove(bar);
      }
      this.activeBars.clear();

      // 停止总体进度条
      if (this.totalBar) {
        this.multibar.remove(this.totalBar);
      }

      // 停止多进度条容器
      this.multibar.stop();
    }

    // 显示最终摘要
    this.printSummary(duration);
  }

  /**
   * 打印下载摘要
   *
   * @param duration - 总耗时（毫秒）
   */
  private printSummary(duration: number): void {
    const successCount = this.results.filter((r) => r.success).length;
    const failCount = this.results.filter((r) => !r.success).length;
    const totalSize = this.results
      .filter((r) => r.success && r.size)
      .reduce((sum, r) => sum + (r.size || 0), 0);

    console.log('\n' + '='.repeat(50));
    console.log('Download Summary');
    console.log('='.repeat(50));
    console.log(`Total files:    ${this.total}`);
    console.log(`Successful:     ${successCount}`);
    console.log(`Failed:         ${failCount}`);
    console.log(`Total size:     ${formatFileSize(totalSize)}`);
    console.log(`Duration:       ${formatDuration(duration)}`);
    if (duration > 0) {
      console.log(`Average speed:  ${formatFileSize(totalSize / (duration / 1000))}/s`);
    }
    console.log('='.repeat(50));

    // 显示失败列表
    if (failCount > 0) {
      console.log('\nFailed downloads:');
      this.results
        .filter((r) => !r.success)
        .forEach((r, i) => {
          console.log(`  ${i + 1}. ${r.url}`);
          if (r.error) {
            console.log(`     Error: ${r.error}`);
          }
        });
    }
  }
}

/**
 * 创建简单的控制台进度显示
 * 适用于不需要复杂进度条的场景
 */
export class SimpleProgress {
  private startTime = Date.now();
  private completed = 0;
  private failed = 0;

  constructor(private total: number) {
    console.log(`Starting download of ${total} files...`);
  }

  /**
   * 更新进度
   */
  update(success: boolean): void {
    if (success) {
      this.completed++;
    } else {
      this.failed++;
    }

    // 每 10% 或完成时输出
    const progress = this.completed + this.failed;
    if (
      progress % Math.max(1, Math.floor(this.total / 10)) === 0 ||
      progress === this.total
    ) {
      console.log(
        `Progress: ${progress}/${this.total} ` +
          `(${(progress / this.total) * 100}%) ` +
          `- ${this.completed} success, ${this.failed} failed`
      );
    }
  }

  /**
   * 完成并显示摘要
   */
  finish(): void {
    const duration = Date.now() - this.startTime;
    console.log(`\nCompleted: ${this.completed} success, ${this.failed} failed`);
    console.log(`Duration: ${formatDuration(duration)}`);
  }
}
