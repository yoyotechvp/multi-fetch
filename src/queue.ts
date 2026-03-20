/**
 * 并发队列模块
 * 实现 Promise Pool / Task Queue 模式控制并发
 *
 * 设计决策：
 * 1. 不使用简单的 Promise.all，因为它会一次性启动所有任务
 * 2. 使用生产者-消费者模式，限制同时运行的任务数量
 * 3. 使用 EventEmitter 进行状态通知，解耦队列逻辑和 UI 更新
 * 4. 使用 setImmediate 避免递归调用导致的栈溢出
 */

import { EventEmitter } from 'events';

/**
 * 任务函数类型
 */
type TaskFunction<T> = () => Promise<T>;

/**
 * 队列中的任务项
 */
interface QueueItem<T> {
  /** 任务 ID */
  id: string;
  /** 任务执行函数 */
  task: TaskFunction<T>;
  /** 任务 resolve */
  resolve: (value: T) => void;
  /** 任务 reject */
  reject: (reason: unknown) => void;
}

/**
 * 队列状态
 */
interface QueueStatus {
  pending: number;
  active: number;
  completed: number;
  failed: number;
}

/**
 * 并发队列类
 * 控制同时执行的任务数量
 */
export class ConcurrentQueue<T = unknown> extends EventEmitter {
  /** 并发限制 */
  private concurrency: number;
  /** 等待队列 */
  private queue: QueueItem<T>[] = [];
  /** 当前运行的任务数 */
  private activeCount = 0;
  /** 已完成任务数 */
  private completedCount = 0;
  /** 失败任务数 */
  private failedCount = 0;
  /** 是否正在运行 */
  private isRunning = false;
  /** 是否已暂停 */
  private isPaused = false;
  /** 是否正在处理队列（防止并发调用） */
  private isProcessing = false;

  /**
   * 创建并发队列
   *
   * @param concurrency - 最大并发数，默认 5
   */
  constructor(concurrency = 5) {
    super();
    this.concurrency = Math.max(1, concurrency);
  }

  /**
   * 添加任务到队列
   *
   * @param id - 任务唯一标识
   * @param task - 任务函数
   * @returns Promise，任务完成时 resolve
   */
  add(id: string, task: TaskFunction<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const item: QueueItem<T> = { id, task, resolve, reject };
      this.queue.push(item);
      this.emit('queue:update', this.getStatus());

      // 尝试启动任务
      this.scheduleProcess();
    });
  }

  /**
   * 批量添加任务
   *
   * @param tasks - 任务数组，每项包含 id 和 task
   * @returns Promise，所有任务完成时 resolve
   */
  addAll(tasks: Array<{ id: string; task: TaskFunction<T> }>): Promise<T[]> {
    return Promise.all(tasks.map(({ id, task }) => this.add(id, task)));
  }

  /**
   * 调度队列处理
   * 使用 setImmediate 避免递归调用导致的栈溢出
   */
  private scheduleProcess(): void {
    if (!this.isProcessing && this.isRunning && !this.isPaused) {
      this.isProcessing = true;
      setImmediate(() => {
        this.isProcessing = false;
        this.processQueue();
      });
    }
  }

  /**
   * 处理队列中的任务
   * 当有可用槽位时，从队列中取出任务执行
   */
  private processQueue(): void {
    // 检查是否可以启动新任务
    while (
      this.isRunning &&
      !this.isPaused &&
      this.activeCount < this.concurrency &&
      this.queue.length > 0
    ) {
      const item = this.queue.shift();
      if (!item) break;

      this.activeCount++;
      this.emit('queue:update', this.getStatus());

      // 执行任务（不等待）
      this.runTask(item);
    }
  }

  /**
   * 执行单个任务
   *
   * @param item - 队列项
   */
  private async runTask(item: QueueItem<T>): Promise<void> {
    this.emit('task:start', { id: item.id, activeCount: this.activeCount });

    try {
      const result = await item.task();
      this.completedCount++;
      item.resolve(result);
      this.emit('task:complete', {
        id: item.id,
        result,
        activeCount: this.activeCount,
      });
    } catch (error) {
      this.failedCount++;
      item.reject(error);
      this.emit('task:error', {
        id: item.id,
        error: error instanceof Error ? error : new Error(String(error)),
        activeCount: this.activeCount,
      });
    } finally {
      this.activeCount--;
      this.emit('queue:update', this.getStatus());

      // 检查队列是否空闲
      if (this.activeCount === 0 && this.queue.length === 0) {
        this.emit('queue:idle');
      } else {
        // 继续处理队列（使用调度避免递归）
        this.scheduleProcess();
      }
    }
  }

  /**
   * 启动队列处理
   */
  start(): void {
    if (!this.isRunning) {
      this.isRunning = true;
      this.scheduleProcess();
    }
  }

  /**
   * 暂停队列（不中断正在运行的任务）
   */
  pause(): void {
    this.isPaused = true;
  }

  /**
   * 恢复队列
   */
  resume(): void {
    if (this.isPaused) {
      this.isPaused = false;
      this.scheduleProcess();
    }
  }

  /**
   * 清空等待队列（不中断正在运行的任务）
   */
  clear(): void {
    // 拒绝所有等待中的任务
    for (const item of this.queue) {
      item.reject(new Error('Queue cleared'));
    }
    this.queue = [];
    this.emit('queue:update', this.getStatus());
  }

  /**
   * 获取当前状态
   *
   * @returns 队列状态信息
   */
  getStatus(): QueueStatus {
    return {
      pending: this.queue.length,
      active: this.activeCount,
      completed: this.completedCount,
      failed: this.failedCount,
    };
  }

  /**
   * 等待队列空闲（所有任务完成）
   *
   * @returns Promise
   */
  onIdle(): Promise<void> {
    return new Promise((resolve) => {
      if (this.activeCount === 0 && this.queue.length === 0) {
        resolve();
      } else {
        this.once('queue:idle', resolve);
      }
    });
  }

  /**
   * 设置并发数
   * 可以动态调整并发限制
   *
   * @param concurrency - 新的并发数
   */
  setConcurrency(concurrency: number): void {
    this.concurrency = Math.max(1, concurrency);
    // 调整后尝试启动更多任务
    this.scheduleProcess();
  }
}

/**
 * 创建限制并发数的函数包装器
 * 简化版的并发控制，适用于简单场景
 *
 * @param concurrency - 最大并发数
 * @returns 包含 add 方法的对象
 */
export function pLimit(concurrency: number) {
  const queue = new ConcurrentQueue(concurrency);
  queue.start();

  return {
    /**
     * 添加任务
     */
    add: <T>(fn: () => Promise<T>, id?: string): Promise<T> => {
      return queue.add(id || generateId(), fn) as Promise<T>;
    },

    /**
     * 等待所有任务完成
     */
    onIdle: (): Promise<void> => queue.onIdle(),

    /**
     * 获取状态
     */
    getStatus: () => queue.getStatus(),
  };
}

/**
 * 生成唯一 ID
 */
function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}
