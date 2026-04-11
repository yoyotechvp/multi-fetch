#!/usr/bin/env node

import { Command } from 'commander';
import { SingleBar, Presets } from 'cli-progress';
import { readUrlsFromFile } from './utils.js';
import { downloadMultipleFiles } from './downloader.js';

// Create CLI program
const program = new Command();

program
  .name('multi-fetch')
  .description('A high-performance CLI tool for concurrent file downloading with retry mechanism, resume support, and rate limiting')
  .version('1.0.0')
  .argument('<file>', 'Path to the file containing URLs (one per line)')
  .option('-c, --concurrency <number>', 'Maximum number of concurrent downloads', '5')
  .option('-r, --retries <number>', 'Maximum number of retry attempts per download', '3')
  .option('-o, --output <directory>', 'Output directory for downloaded files', './downloads')
  .option('-l, --limit-rate <kb/s>', 'Limit download rate in KB/s (0 = unlimited)', '0')
  .option('--no-resume', 'Disable resume capability (do not use .part files)')
  .parse(process.argv);

// Get CLI options and arguments
const options = program.opts();
const urlFile = program.args[0];

// Parse numeric options
const concurrency = parseInt(options.concurrency, 10);
const retries = parseInt(options.retries, 10);
const limitRate = parseInt(options.limitRate, 10);
const outputDir = options.output;
const resume = options.resume !== false; // Default to true unless --no-resume

// Validate options
if (isNaN(concurrency) || concurrency < 1) {
  console.error('Error: Concurrency must be a positive number');
  process.exit(1);
}

if (isNaN(retries) || retries < 0) {
  console.error('Error: Retries must be a non-negative number');
  process.exit(1);
}

if (isNaN(limitRate) || limitRate < 0) {
  console.error('Error: Limit rate must be a non-negative number');
  process.exit(1);
}

/**
 * Main function to run the CLI tool
 */
async function main() {
  try {
    // Read URLs from file
    console.log(`Reading URLs from ${urlFile}...`);
    const urls = await readUrlsFromFile(urlFile);
    
    if (urls.length === 0) {
      console.log('No URLs found in the file.');
      process.exit(0);
    }
    
    console.log(`Found ${urls.length} URLs to download.`);
    if (limitRate > 0) {
      console.log(`Rate limit: ${limitRate} KB/s`);
    }
    if (resume) {
      console.log('Resume support: enabled (.part files will be used)');
    }
    console.log();

    // Create progress bar
    const progressBar = new SingleBar({
      format: 'Downloading |{bar}| {percentage}% | {value}/{total} | Active: {active}',
      barCompleteChar: '\u2588',
      barIncompleteChar: '\u2591',
      hideCursor: true
    }, Presets.shades_classic);

    // Track active downloads
    let completed = 0;
    let active = 0;
    const results = [];

    // Start progress bar
    progressBar.start(urls.length, 0, { active: 0 });

    // Start downloading
    const downloadPromise = downloadMultipleFiles(urls, outputDir, {
      concurrency,
      retries,
      limitRate,
      resume,
      onProgress: (result) => {
        completed++;
        active = Math.max(0, active - 1);
        results.push(result);
        progressBar.update(completed, { active });
      }
    });

    // Update active count periodically (simulated)
    const activeInterval = setInterval(() => {
      const currentActive = Math.min(concurrency, urls.length - completed);
      if (currentActive !== active) {
        active = currentActive;
        progressBar.update(completed, { active });
      }
    }, 100);

    // Wait for all downloads to complete
    const finalResults = await downloadPromise;
    clearInterval(activeInterval);

    // Stop progress bar
    progressBar.stop();
    console.log('\nDownload complete!\n');

    // Generate summary
    const successful = finalResults.filter(r => r.success).length;
    const failed = finalResults.filter(r => !r.success).length;
    const resumedCount = finalResults.filter(r => r.resumed).length;
    const failedResults = finalResults.filter(r => !r.success);

    console.log('=== Summary ===');
    console.log(`Total URLs: ${urls.length}`);
    console.log(`Successful: ${successful}`);
    console.log(`Failed: ${failed}`);
    if (resume && resumedCount > 0) {
      console.log(`Resumed downloads: ${resumedCount}`);
    }
    
    if (failed > 0) {
      console.log('\n=== Failed Downloads ===');
      failedResults.forEach((result, index) => {
        console.log(`${index + 1}. URL: ${result.url}`);
        console.log(`   Error: ${result.error}`);
        console.log();
      });
    }

    // Exit with appropriate code
    process.exit(failed > 0 ? 1 : 0);
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  }
}

// Run the main function
main();
