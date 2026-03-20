# multi-fetch
你是一个资深 Node.js 工程师，请实现一个高质量的 CLI 工具：multi-fetch

## 技术要求
- 使用 Node.js
- 使用 commander 构建 CLI
- 使用原生 fetch（或 node-fetch）进行下载
- 使用现代 ES Module 语法
- 代码结构清晰，可维护

---

## 功能需求

实现一个命令行工具：multi-fetch

### 基本功能
- 从一个文件中读取 URL 列表（每行一个 URL）
- 下载所有资源到本地目录（默认 ./downloads）

---

### 并发控制
- 支持参数：
  --concurrency <number>
- 控制同时下载的任务数量
- 默认并发数为 5

---

### 进度显示
- 在 CLI 中显示下载进度
- 至少包括：
  - 总任务数
  - 已完成数量
  - 当前进行中的任务
- 可选：
  - 每个文件下载进度
- 推荐使用：
  - cli-progress 或自定义实现

---

### 失败重试机制
- 下载失败自动重试
- 支持指数退避（exponential backoff）

要求：
- 最大重试次数：3（可配置 --retries）
- 退避策略：
  500ms → 1000ms → 2000ms（可实现为 2^n * baseDelay）

---

### 文件命名
- 默认从 URL 推导文件名
- 若冲突需自动重命名或覆盖（提供策略说明）

---

### 错误处理
- 网络错误、超时、无效 URL 必须处理
- 最终输出：
  - 成功数量
  - 失败数量
  - 失败列表

---

### CLI 使用方式

示例：
```bash
multi-fetch urls.txt \
  --concurrency 10 \
  --retries 5 \
  --output ./files
```

## 工程要求（重点）

### 代码结构
请拆分模块，例如：
- cli.ts / index.ts
- downloader.ts（核心调度）
- retry.ts（重试逻辑）
- utils.ts

### 并发实现要求
- 不要使用简单 Promise.all，请实现：
- 并发队列（Promise Pool / Task Queue）
- 或使用 p-limit（需说明原因）

### 可读性要求
- 所有关键逻辑必须有注释
- 对设计决策进行简要说明