# Contributing

欢迎提交 Issue 和 Pull Request 来改进这个项目。

## 开发前准备

1. 安装 Node.js 18+ 与 Python 3.10+
2. 执行 `npm install`
3. 执行 `pip install -r python_service/requirements.txt`
4. 复制 `.env.example` 为 `.env` 并填写本地配置

## 提交前检查

- 不要提交 `.env`
- 不要提交 `stock-monitor.db`
- 确保本地可以正常启动 `npm start`
- 如修改 Python 侧逻辑，确认 sidecar 可以正常启动

## Pull Request 建议

- 标题写清楚改动目的
- 描述中说明改了什么、为什么改
- 如果涉及界面改动，附上截图或录屏
