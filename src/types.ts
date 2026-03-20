/**
 * 类型定义文件
 * 集中管理所有接口和类型定义，提高代码可维护性
 */

/**
 * CLI 配置选项
 * 对应命令行参数的结构化定义
 */
export interface CliOptions {
  /** 并发下载数量，默认 5 */
  concurrency: number;
  /** 最大重试次数，默认 3 */
  retries: number;
  /** 输出目录，默认 ./downloads */
  output: string;
  /** 基础延迟时间（毫秒），用于指数退避计算，默认 500 */
  baseDelay: number;
  /** 请求超时时间（毫秒），默认 30000 */
  timeout: number;
  /** 干运行模式，只解析 URL 不下载 */
  dryRun: boolean;
}

/**
 * 下载任务结果
 * 记录单个 URL 的下载执行结果
 */
export interface DownloadResult {
  /** 原始 URL */
  url: string;
  /** 是否成功 */
  success: boolean;
  /** 本地文件路径（成功时） */
  filePath?: string;
  /** 错误信息（失败时） */
  error?: string;
  /** 文件大小（字节） */
  size?: number;
  /** 实际尝试次数 */
  attempts: number;
}

/**
 * 下载任务
 * 内部使用的任务结构
 */
export interface DownloadTask {
  /** 任务唯一标识 */
  id: string;
  /** 下载 URL */
  url: string;
  /** 目标文件路径 */
  outputPath: string;
  /** 当前重试次数 */
  retryCount: number;
  /** 任务状态 */
  status: 'pending' | 'downloading' | 'completed' | 'failed';
}

/**
 * 进度信息
 * 用于进度显示的数据结构
 */
export interface ProgressInfo {
  /** 总任务数 */
  total: number;
  /** 已完成数量 */
  completed: number;
  /** 失败数量 */
  failed: number;
  /** 进行中数量 */
  active: number;
  /** 等待中数量 */
  pending: number;
  /** 当前速度（字节/秒） */
  speed?: number;
}

/**
 * 重试配置
 */
export interface RetryConfig {
  /** 最大重试次数 */
  maxRetries: number;
  /** 基础延迟时间（毫秒） */
  baseDelay: number;
  /** 是否使用指数退避 */
  useExponentialBackoff: boolean;
}

/**
 * 下载配置
 */
export interface DownloadConfig {
  /** 输出目录 */
  outputDir: string;
  /** 超时时间（毫秒） */
  timeout: number;
  /** 重试配置 */
  retry: RetryConfig;
}
