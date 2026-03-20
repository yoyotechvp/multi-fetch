#!/usr/bin/env node

/**
 * multi-fetch CLI 入口
 * 
 * 命令行工具，用于并发下载多个文件
 * 
 * 使用示例：
 *   multi-fetch urls.txt --concurrency 10 --retries 5 --output ./files
 * 
 * 支持的参数：
 *   -c, --concurrency  并发数（默认 5）
 *   -o, --output       输出目录（默认 ./downloads）
 *   -r, --retries      最大重试次数（默认 3）
 *   -t, --timeout      请求超时时间（默认 30000ms）
 *   --base-delay       重试基础延迟（默认 500ms）
 *   --naming           文件命名策略：rename 或 overwrite（默认 rename）
 */

import { Command } from 'commander';
import fs from 'fs';
import { Downloader } from './downloader.js';
import { readUrlsFromFile } from './utils.js';

const program = new Command();

program
  .name('multi-fetch')
  .description('A CLI tool for concurrent downloads with retry support')
  .version('1.0.0')
  .argument('<file>', 'File containing URLs (one per line)')
  .option('-c, --concurrency <number>', 'Number of concurrent downloads', '5')
  .option('-o, --output <dir>', 'Output directory', './downloads')
  .option('-r, --retries <number>', 'Maximum retry attempts', '3')
  .option('-t, --timeout <ms>', 'Request timeout in milliseconds', '30000')
  .option('--base-delay <ms>', 'Base delay for retry backoff', '500')
  .option('--naming <strategy>', 'File naming strategy: rename or overwrite', 'rename')
  .action(async (file: string, options) => {
    if (!fs.existsSync(file)) {
      console.error(`Error: File not found: ${file}`);
      process.exit(1);
    }

    const concurrency = parseInt(options.concurrency, 10);
    const maxRetries = parseInt(options.retries, 10);
    const timeout = parseInt(options.timeout, 10);
    const baseDelay = parseInt(options.baseDelay, 10);

    if (isNaN(concurrency) || concurrency < 1) {
      console.error('Error: concurrency must be a positive number');
      process.exit(1);
    }

    if (isNaN(maxRetries) || maxRetries < 0) {
      console.error('Error: retries must be a non-negative number');
      process.exit(1);
    }

    if (!['rename', 'overwrite'].includes(options.naming)) {
      console.error('Error: naming strategy must be "rename" or "overwrite"');
      process.exit(1);
    }

    console.log('multi-fetch v1.0.0');
    console.log('='.repeat(50));
    console.log(`Input file:    ${file}`);
    console.log(`Output dir:    ${options.output}`);
    console.log(`Concurrency:   ${concurrency}`);
    console.log(`Max retries:   ${maxRetries}`);
    console.log(`Timeout:       ${timeout}ms`);
    console.log(`Naming:        ${options.naming}`);
    console.log('='.repeat(50) + '\n');

    const urls = readUrlsFromFile(file);
    
    if (urls.length === 0) {
      console.log('No valid URLs found in the file.');
      process.exit(0);
    }

    console.log(`Found ${urls.length} URLs to download.\n`);

    const downloader = new Downloader({
      concurrency,
      outputDir: options.output,
      maxRetries,
      timeout,
      baseDelay,
      namingStrategy: options.naming
    });

    await downloader.downloadAll(urls);
    downloader.printSummary();
  });

program.parse();
