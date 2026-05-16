# 股票监测本地网页工具（还需修改更新！！！暂不可用）

一个基于 Node 本地服务 + 原生 HTML/CSS/JavaScript + Python + SQLite 的本地浏览器股票监控与 AI 分析工具。

## 功能概览

- 自选股管理：添加、删除、启动后自动恢复
- 实时行情更新：通过 WebSocket 行情源订阅自选股
- 本地日线存储：实时数据写入 SQLite 的 `daily_quotes`
- K 线 + 成交量：使用 Lightweight Charts 绘制
- 价格预警：高于/低于阈值触发系统通知
- AI 分析：由本地 Python sidecar 完成技术面、新闻面和风险决策分析

## 技术栈

- Node.js 本地 HTTP 服务
- Vanilla HTML/CSS/JavaScript
- Python FastAPI sidecar
- SQLite (`sqlite3`)
- WebSocket (`ws`)
- Lightweight Charts
- OpenAI 兼容模型接口

## 目录结构

```text
.
├─ server.js
├─ renderer.js
├─ chart.js
├─ database.js
├─ marketData.js
├─ alerts.js
├─ agent.js
├─ config.js
├─ index.html
├─ styles.css
├─ providers/
├─ python_service/
├─ .env.example
└─ stock-monitor.db
```

## 运行环境

- Node.js 18+
- Python 3.10+
- Windows / macOS / Linux

## 安装依赖

### JavaScript

```bash
npm install
```

### Python

```bash
pip install -r python_service/requirements.txt
```

## 环境配置

复制一份环境变量模板：

```bash
cp .env.example .env
```

然后按需填写。

### 1. 配置大模型 API

本项目支持三种配置优先级：

1. 直接使用通用 OpenAI 兼容配置：
   - `LLM_API_KEY`
   - `LLM_BASE_URL`
   - `LLM_MODEL`
2. 未配置上面三项时，自动尝试 DashScope：
   - `DASHSCOPE_API_KEY`
   - `DASHSCOPE_BASE_URL`
3. 再回退到 DeepSeek：
   - `DEEPSEEK_API_KEY`
   - `DEEPSEEK_BASE_URL`

### 2. 配置 AllTick Token

项目默认使用 AllTick 的股票 WebSocket 地址：

- `wss://quote.alltick.co/quote-stock-b-ws-api`

你需要先自行申请 Token，然后填入：

- `ALLTICK_TOKEN=你的令牌`

如果没有配置 Token：

- 应用仍可启动
- 自选股、数据库、图表、AI 功能仍可用
- 实时行情会退化为本地快照与已落库数据，不会真正联网订阅

### 3. 配置新闻搜索

推荐使用 Tavily：

- `TAVILY_API_KEY=你的 Tavily Key`

未配置时，AI 模块仍会工作，但会在结果中说明新闻数据不可用。

### 4. 配置 Python sidecar

默认配置如下：

- `PYTHON_EXECUTABLE=python`
- `PYTHON_SERVICE_HOST=127.0.0.1`
- `PYTHON_SERVICE_PORT=8765`
- `PYTHON_SERVICE_AUTOSTART=1`
- `PYTHON_SERVICE_TIMEOUT_MS=120000`

默认情况下本地 Node 服务会自动拉起 Python sidecar；也可以手动启动。

## 启动项目

### 自动拉起 Python sidecar 并打开本地网址

```bash
npm start
```

启动后会自动打开类似下面的本地地址：

```text
http://127.0.0.1:8766
```

### 手动启动 Python sidecar

```bash
npm run start:python
npm start
```

## npm scripts

- `npm start`：启动本地 Web 服务
- `npm run start:web`：启动本地 Web 服务
- `npm run start:python`：启动 Python sidecar
- `npm run start:electron-legacy`：启动旧版 Electron 入口

## 主要文件说明

- `server.js`：Node 本地服务主入口、HTTP API 与 SSE 事件总线
- `browser-api.js`：浏览器端 `window.api` 桥接层
- `main.js`：旧的 Electron 主进程入口（保留作 legacy 参考）
- `preload.js`：旧的 Electron 安全桥接 API
- `renderer.js`：前端交互逻辑
- `chart.js`：K 线图封装
- `database.js`：SQLite 建表与读写
- `marketData.js`：行情服务总控
- `providers/alltick.js`：AllTick WebSocket Provider
- `alerts.js`：预警判断与通知
- `agent.js`：JS -> Python 分析客户端
- `python_service/app.py`：Python sidecar HTTP 入口
- `python_service/agent_service.py`：Python 多阶段 AI 分析编排
- `python_service/news.py`：Python 新闻抓取
- `python_service/indicators.py`：Python 技术指标计算
- `config.js`：环境变量与运行配置

## 首次运行会生成

- `.env`：你的本地环境配置文件
- `stock-monitor.db`：本地 SQLite 数据库文件

这两个文件都不建议上传到 GitHub。

## GitHub 上传前建议

- 确认 `.env` 中没有真实 API Key
- 确认 `stock-monitor.db` 没有被提交
- 首次提交前检查 `.gitignore` 是否生效
- 如需开源，建议补充项目截图和更准确的版权年份/姓名

## 建议验证顺序

1. `pip install -r python_service/requirements.txt`
2. `npm install`
3. 启动 `npm start`
4. 确认浏览器自动打开本地网址并正常加载页面
5. 观察 AI 按钮点击后是否出现流式 chunk
6. 分析完成后检查 `ai_advice` 是否写入 SQLite
7. 停掉 Python sidecar，确认前端收到错误提示而不是卡死
