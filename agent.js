const { spawn } = require('child_process');

class PythonAnalysisService {
  constructor({ config, log }) {
    this.config = config;
    this.log = log || (() => {});
    this.child = null;
    this.stdoutBuffer = '';
    this.stderrBuffer = '';
  }

  get baseUrl() {
    return `http://${this.config.python.host}:${this.config.python.port}`;
  }

  handleStreamData(bufferKey, level, message, chunk) {
    this[bufferKey] += chunk.toString('utf-8');
    const lines = this[bufferKey].split(/\r?\n/);
    this[bufferKey] = lines.pop() || '';

    for (const line of lines) {
      const text = line.trim();
      if (!text) {
        continue;
      }
      this.log(level, message, { output: text });
    }
  }

  flushStreamBuffer(bufferKey, level, message) {
    const text = this[bufferKey].trim();
    if (!text) {
      return;
    }
    this.log(level, message, { output: text });
    this[bufferKey] = '';
  }

  attachProcessLogging() {
    if (this.child?.stdout) {
      this.child.stdout.on('data', (chunk) => {
        this.handleStreamData('stdoutBuffer', 'info', 'Python service output.', chunk);
      });
    }

    if (this.child?.stderr) {
      this.child.stderr.on('data', (chunk) => {
        this.handleStreamData('stderrBuffer', 'error', 'Python service error output.', chunk);
      });
    }
  }

  async ensureStarted() {
    if (this.child) {
      return;
    }

    if (!this.config.python.autoStart) {
      this.log('info', 'Python analysis service auto-start is disabled; trying to connect to an existing instance.', {
        host: this.config.python.host,
        port: this.config.python.port
      });
      return;
    }

    const pythonCommand = process.env.PYTHON_EXECUTABLE || 'python';
    this.log('info', 'Preparing to start Python analysis service.', {
      host: this.config.python.host,
      port: this.config.python.port,
      command: pythonCommand
    });

    this.child = spawn(pythonCommand, ['-m', 'uvicorn', 'python_service.app:app', '--host', this.config.python.host, '--port', String(this.config.python.port)], {
      cwd: __dirname,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });

    this.stdoutBuffer = '';
    this.stderrBuffer = '';
    this.attachProcessLogging();

    this.child.once('error', (error) => {
      this.log('error', 'Failed to start Python analysis service process.', error);
    });

    this.child.once('exit', (code, signal) => {
      this.flushStreamBuffer('stdoutBuffer', 'info', 'Python service output.');
      this.flushStreamBuffer('stderrBuffer', 'error', 'Python service error output.');
      this.log('info', 'Python analysis service exited.', { code, signal });
      this.child = null;
    });

    this.log('info', 'Python analysis service process spawned.', {
      pid: this.child.pid
    });

    await this.waitForHealth();
  }

  async waitForHealth() {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`${this.baseUrl}/health`);
        if (response.ok) {
          this.log('info', 'Python analysis service health check passed.');
          return;
        }
      } catch {
        // keep waiting
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    this.log('error', 'Python analysis service startup timed out.');
    throw new Error('Python analysis service startup timed out.');
  }

  async runAnalysis({ requestId, stockCode, stockName, quote, history, watchlistItem, onChunk, onComplete, onError }) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.python.timeoutMs);

    try {
      await this.ensureStarted();
      this.log('info', 'Calling Python analysis endpoint.', {
        requestId,
        stockCode
      });

      const response = await fetch(`${this.baseUrl}/analysis/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          requestId,
          stockCode,
          stockName,
          quote,
          history,
          watchlistItem
        }),
        signal: controller.signal
      });

      if (!response.ok || !response.body) {
        throw new Error(`Python analysis service request failed: HTTP ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.trim()) {
            continue;
          }
          const payload = JSON.parse(line);
          if (payload.type === 'chunk' && payload.chunk) {
            onChunk(payload.chunk);
          } else if (payload.type === 'complete' && payload.result) {
            this.log('info', 'Python analysis endpoint returned a completion event.', {
              requestId,
              stockCode,
              modelName: payload.result.modelName
            });
            await onComplete(payload.result);
          } else if (payload.type === 'error') {
            throw new Error(payload.message || 'Python analysis failed.');
          }
        }
      }

      if (buffer.trim()) {
        const payload = JSON.parse(buffer);
        if (payload.type === 'chunk' && payload.chunk) {
          onChunk(payload.chunk);
        } else if (payload.type === 'complete' && payload.result) {
          this.log('info', 'Python analysis endpoint returned a completion event.', {
            requestId,
            stockCode,
            modelName: payload.result.modelName
          });
          await onComplete(payload.result);
        } else if (payload.type === 'error') {
          throw new Error(payload.message || 'Python analysis failed.');
        }
      }
    } catch (error) {
      this.log('error', 'Python analysis endpoint call failed.', {
        requestId,
        stockCode,
        message: error.message
      });
      onError(error);
    } finally {
      clearTimeout(timeout);
    }
  }

  async stop() {
    if (!this.child) {
      return;
    }

    this.log('info', 'Preparing to stop Python analysis service.', {
      pid: this.child.pid
    });
    this.child.kill();
    this.child = null;
  }
}

module.exports = {
  PythonAnalysisService
};
