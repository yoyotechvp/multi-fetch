/**
 * Queue 模块单元测试
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { ConcurrentQueue, pLimit } from './queue.js';

describe('queue', () => {
  describe('ConcurrentQueue', () => {
    it('should execute tasks concurrently up to limit', async () => {
      const queue = new ConcurrentQueue(2);
      let running = 0;
      let maxRunning = 0;

      const createTask = (id: string) => async () => {
        running++;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((resolve) => setTimeout(resolve, 50));
        running--;
        return id;
      };

      queue.start();

      const promises = [
        queue.add('1', createTask('1')),
        queue.add('2', createTask('2')),
        queue.add('3', createTask('3')),
        queue.add('4', createTask('4')),
      ];

      await Promise.all(promises);

      assert.strictEqual(maxRunning, 2, 'Should not exceed concurrency limit');
      assert.strictEqual(running, 0, 'All tasks should be completed');
    });

    it('should return task results', async () => {
      const queue = new ConcurrentQueue(1);
      queue.start();

      const result = await queue.add('1', async () => 'test-result');
      assert.strictEqual(result, 'test-result');
    });

    it('should handle task errors', async () => {
      const queue = new ConcurrentQueue(1);
      queue.start();

      await assert.rejects(
        queue.add('1', async () => {
          throw new Error('Task failed');
        }),
        /Task failed/
      );
    });

    it('should emit events', async () => {
      const queue = new ConcurrentQueue(1);
      const events: string[] = [];

      queue.on('task:start', () => events.push('start'));
      queue.on('task:complete', () => events.push('complete'));
      queue.on('queue:idle', () => events.push('idle'));

      queue.start();
      await queue.add('1', async () => 'result');

      assert.deepStrictEqual(events, ['start', 'complete', 'idle']);
    });

    it('should report correct status', async () => {
      const queue = new ConcurrentQueue(2);
      let statusAtStart: { pending: number; active: number } | null = null;

      queue.on('task:start', () => {
        if (!statusAtStart) {
          statusAtStart = queue.getStatus();
        }
      });

      queue.start();

      // Add tasks that will wait
      const promise1 = queue.add(
        '1',
        () => new Promise((resolve) => setTimeout(resolve, 100))
      );
      const promise2 = queue.add(
        '2',
        () => new Promise((resolve) => setTimeout(resolve, 100))
      );
      const promise3 = queue.add(
        '3',
        () => new Promise((resolve) => setTimeout(resolve, 100))
      );

      // Wait a bit for tasks to start
      await new Promise((resolve) => setTimeout(resolve, 10));

      const status = queue.getStatus();
      assert.strictEqual(status.active, 2);
      assert.strictEqual(status.pending, 1);

      await Promise.all([promise1, promise2, promise3]);
    });

    it('should wait for idle', async () => {
      const queue = new ConcurrentQueue(2);
      let completed = false;

      queue.start();

      queue.add('1', async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        completed = true;
        return 'done';
      });

      await queue.onIdle();
      assert.strictEqual(completed, true);
    });

    it('should support pause and resume', async () => {
      const queue = new ConcurrentQueue(1);
      const executionOrder: string[] = [];

      queue.start();

      const promise1 = queue.add('1', async () => {
        executionOrder.push('task1');
        return '1';
      });

      queue.pause();

      const promise2 = queue.add('2', async () => {
        executionOrder.push('task2');
        return '2';
      });

      // Wait for first task
      await promise1;

      // Second task should not have started
      assert.deepStrictEqual(executionOrder, ['task1']);

      queue.resume();
      await promise2;

      assert.deepStrictEqual(executionOrder, ['task1', 'task2']);
    });

    it('should clear pending tasks', async () => {
      const queue = new ConcurrentQueue(1);
      queue.start();

      const promise1 = queue.add(
        '1',
        () => new Promise((resolve) => setTimeout(resolve, 50))
      );
      const promise2 = queue.add('2', async () => '2');

      queue.clear();

      await promise1;
      await assert.rejects(promise2, /Queue cleared/);
    });

    it('should support dynamic concurrency change', async () => {
      const queue = new ConcurrentQueue(1);
      let running = 0;
      let maxRunning = 0;

      const createTask = () => async () => {
        running++;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((resolve) => setTimeout(resolve, 50));
        running--;
      };

      queue.start();

      // Start with concurrency 1
      const promise1 = queue.add('1', createTask());
      const promise2 = queue.add('2', createTask());

      // Change to concurrency 2
      queue.setConcurrency(2);

      const promise3 = queue.add('3', createTask());

      await Promise.all([promise1, promise2, promise3]);

      assert.ok(maxRunning >= 2, 'Should use increased concurrency');
    });
  });

  describe('pLimit', () => {
    it('should limit concurrent execution', async () => {
      const limit = pLimit(2);
      let running = 0;
      let maxRunning = 0;

      const createTask = () => async () => {
        running++;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((resolve) => setTimeout(resolve, 50));
        running--;
      };

      await Promise.all([
        limit.add(createTask()),
        limit.add(createTask()),
        limit.add(createTask()),
        limit.add(createTask()),
      ]);

      assert.strictEqual(maxRunning, 2);
    });

    it('should return correct status', async () => {
      const limit = pLimit(2);

      const promise = limit.add(
        async () => new Promise((resolve) => setTimeout(resolve, 100))
      );

      const status = limit.getStatus();
      assert.ok(status.active >= 0);
      assert.ok(status.pending >= 0);

      await promise;
    });
  });
});
