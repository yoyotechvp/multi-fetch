#!/usr/bin/env node

/**
 * multi-fetch CLI 入口
 *
 * 一个高质量的并发文件下载工具
 *
 * 特性：
 * - 并发控制：使用 Promise Pool 模式控制同时下载的任务数
 * - 失败重试：支持指数退避策略的自动重试
 * - 进度显示：实时显示下载进度和状态
 * - 流式下载：支持大文件下载，内存友好
 *
 * 使用方法：
 *   multi-fetch urls.txt --concurrency 10 --retries 5 --output ./files
 */

import { Command } from 'commander';
import { readFile } from 'fs/promises';
import { resolve } from 'path';
import { downloadFromFile } from './downloader.js';
import { parseUrlList } from './utils.js';
import type { CliOptions } from './types.js';

// 读取 package.json 获取版本号
const packageJson = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf-8')
);

/**
 * 创建并配置 CLI
 */
const program = new Command();

program
  .name('multi-fetch')
  .description('A high-quality CLI tool for concurrent file downloading')
  .version(packageJson.version)
  .argument('<file>', 'Path to file containing URLs (one per line)')
  .option(
    '-c, --concurrency <number>',
    'Number of concurrent downloads',
    parseInt,
    5
  )
  .option(
    '-r, --retries <number>',
    'Maximum number of retries for failed downloads',
    parseInt,
    3
  )
  .option(
    '-o, --output <directory>',
    'Output directory for downloaded files',
    './downloads'
  )
  .option(
    '-d, --base-delay <milliseconds>',
    'Base delay for exponential backoff (ms)',
    parseInt,
    500
  )
  .option(
    '-t, --timeout <milliseconds>',
    'Request timeout in milliseconds',
    parseInt,
    30000
  )
  .option(
    '--dry-run',
    'Parse URLs without downloading',
    false
  )
  .action(async (file: string, options: CliOptions) => {
    try {
      // 验证参数
      validateOptions(options);

      // 解析文件路径
      const filePath = resolve(file);

      // 读取 URL 文件
      console.log(`Reading URLs from: ${filePath}`);
      const content = await readFile(filePath, 'utf-8');
      const urls = parseUrlList(content);

      if (urls.length === 0) {
        console.error('Error: No valid URLs found in file');
        process.exit(1);
      }

      console.log(`Found ${urls.length} valid URLs`);

      // 干运行模式：只显示 URL 不下载
      if (options.dryRun) {
        console.log('\nURLs to download:');
        urls.forEach((url, i) => {
          console.log(`  ${i + 1}. ${url}`);
        });
        console.log('\nDry run complete. No files were downloaded.');
        return;
      }

      // 解析输出目录
      const outputDir = resolve(options.output);
      console.log(`Output directory: ${outputDir}`);
      console.log(`Concurrency: ${options.concurrency}`);
      console.log(`Max retries: ${options.retries}`);
      console.log(`Timeout: ${options.timeout}ms`);
      console.log('');

      // 执行下载
      const results = await downloadFromFile(filePath, {
        ...options,
        output: outputDir,
      });

      // 输出最终统计
      const successCount = results.filter(r => r.success).length;
      const failCount = results.filter(r => !r.success).length;

      console.log('\n' + '='.repeat(50));
      console.log('Download Complete');
      console.log('='.repeat(50));
      console.log(`Total:   ${results.length}`);
      console.log(`Success: ${successCount}`);
      console.log(`Failed:  ${failCount}`);

      // 如果有失败，返回非零退出码
      if (failCount > 0) {
        process.exit(1);
      }
    } catch (error) {
      console.error(
        'Error:',
        error instanceof Error ? error.message : String(error)
      );
      process.exit(1);
    }
  });

/**
 * 验证 CLI 选项
 *
 * @param options - 解析后的选项
 * @throws 验证失败时抛出错误
 */
function validateOptions(options: CliOptions): void {
  // 验证并发数
  if (options.concurrency < 1 || options.concurrency > 100) {
    throw new Error('Concurrency must be between 1 and 100');
  }

  // 验证重试次数
  if (options.retries < 0 || options.retries > 10) {
    throw new Error('Retries must be between 0 and 10');
  }

  // 验证基础延迟
  if (options.baseDelay < 100) {
    throw new Error('Base delay must be at least 100ms');
  }

  // 验证超时时间
  if (options.timeout < 1000) {
    throw new Error('Timeout must be at least 1000ms');
  }
}

// 解析命令行参数
program.parse();
