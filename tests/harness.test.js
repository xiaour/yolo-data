import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HarnessFactory,
  ResponsesApiHarness,
} from '../src/harness.js';

function responsePayload({ text = '', calls = [], usage = {} } = {}) {
  return {
    output: [
      ...(text ? [{
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text }],
      }] : []),
      ...calls.map((call, index) => ({
        type: 'function_call',
        id: call.id ?? `fc-${index + 1}`,
        call_id: call.callId ?? `call-${index + 1}`,
        name: call.name,
        arguments: JSON.stringify(call.args ?? {}),
      })),
    ],
    usage,
  };
}

test('harness factory builds an agent-scoped model runtime', async () => {
  process.env.TEST_AGENT_LLM_KEY = 'agent-key';
  let capturedBody = null;
  let capturedUrl = null;
  const factory = new HarnessFactory({
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    temperature: 0.1,
    maxTokens: 0,
    timeoutMs: 5_000,
    maxToolRounds: 4,
  }, async (url, options) => {
    capturedUrl = url;
    capturedBody = JSON.parse(options.body);
    return new Response(JSON.stringify(responsePayload({
      text: '已按主题模型配置完成分析。',
      usage: { total_tokens: 42 },
    })), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  const harness = factory.forTheme({
    provider: 'openai-compatible',
    model: 'deepseek-reasoner',
    baseUrl: 'https://agent.example/v1',
    apiKeyEnv: 'TEST_AGENT_LLM_KEY',
    temperature: 0.4,
  });
  const result = await harness.run({
    messages: [{ role: 'user', content: '测试' }],
    tools: [],
    executeTool: async () => ({}),
  });

  assert.equal(harness.mode, 'responses');
  assert.equal(harness.model, 'deepseek-reasoner');
  assert.equal(capturedUrl, 'https://agent.example/v1/responses');
  assert.equal(capturedBody.model, 'deepseek-reasoner');
  assert.equal(capturedBody.temperature, 0.4);
  assert.deepEqual(capturedBody.input, [{ role: 'user', content: '测试' }]);
  assert.equal(capturedBody.store, false);
  assert.equal(capturedBody.messages, undefined);
  assert.equal(result.content, '已按主题模型配置完成分析。');
  delete process.env.TEST_AGENT_LLM_KEY;
});

test('Responses API function-call output is carried into the next model round', async () => {
  const requests = [];
  const replies = [
    responsePayload({ calls: [{ callId: 'call-lookup', name: 'lookup', args: { id: 7 } }] }),
    responsePayload({ text: '查询完成。', usage: { total_tokens: 18 } }),
  ];
  const harness = new ResponsesApiHarness({
    baseUrl: 'https://models.example/v1',
    apiKey: 'test-key',
    model: 'test-model',
    maxTokens: 512,
    fetchImpl: async (url, options) => {
      requests.push({ url, body: JSON.parse(options.body) });
      return new Response(JSON.stringify(replies.shift()), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const result = await harness.run({
    messages: [{ role: 'user', content: '查询 7' }],
    tools: [{
      type: 'function',
      function: {
        name: 'lookup',
        description: '查询记录',
        parameters: {
          type: 'object',
          properties: { id: { type: 'integer' } },
          required: ['id'],
        },
      },
    }],
    executeTool: async (name, args) => ({ name, id: args.id, value: 42 }),
  });

  assert.equal(result.content, '查询完成。');
  assert.equal(requests.length, 2);
  assert.ok(requests.every((request) => request.url.endsWith('/responses')));
  assert.equal(requests[0].body.max_output_tokens, 512);
  assert.equal(requests[0].body.max_tokens, undefined);
  assert.deepEqual(requests[0].body.tools[0], {
    type: 'function',
    name: 'lookup',
    description: '查询记录',
    parameters: {
      type: 'object',
      properties: { id: { type: 'integer' } },
      required: ['id'],
    },
  });
  assert.ok(requests[1].body.input.some((item) => (
    item.type === 'function_call' && item.call_id === 'call-lookup'
  )));
  assert.ok(requests[1].body.input.some((item) => (
    item.type === 'function_call_output'
    && item.call_id === 'call-lookup'
    && JSON.parse(item.output).value === 42
  )));
});

test('model request timeout is reported distinctly from a generic abort', async () => {
  const harness = new ResponsesApiHarness({
    baseUrl: 'https://api.example/v1',
    apiKey: 'test-key',
    model: 'test-model',
    timeoutMs: 5,
    fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  });
  await assert.rejects(
    harness.chat([], []),
    /模型服务请求超时（5 毫秒）/,
  );
});

test('yolo-conf default model is throttled to one request per second', async () => {
  const startedAt = [];
  const factory = new HarnessFactory({
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'default-key',
    model: 'deepseek-chat',
    timeoutMs: 5_000,
  }, async () => {
    startedAt.push(Date.now());
    return new Response(JSON.stringify(responsePayload({ text: 'ok' })), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  const harness = factory.forTheme({
    model: 'deepseek-chat',
    baseUrl: 'https://api.deepseek.com/v1',
    isDefaultConfModel: true,
  });
  await Promise.all([
    harness.chat([], []),
    harness.chat([], []),
  ]);
  assert.equal(startedAt.length, 2);
  assert.ok(startedAt[1] - startedAt[0] >= 950);
});

test('harness factory decrypts a theme-scoped API key', async () => {
  let authorization = null;
  const factory = new HarnessFactory({
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    temperature: 0.1,
    maxTokens: 0,
    timeoutMs: 5_000,
    maxToolRounds: 2,
  }, async (_url, options) => {
    authorization = options.headers.Authorization;
    return new Response(JSON.stringify(responsePayload({ text: 'ok' })), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }, null, {
    decrypt: () => 'stored-theme-key',
  });

  const harness = factory.forTheme({
    model: 'deepseek-chat',
    apiKeyEncrypted: 'ENC:test',
  });
  await harness.run({
    messages: [{ role: 'user', content: '测试' }],
    tools: [],
    executeTool: async () => ({}),
  });

  assert.equal(harness.mode, 'responses');
  assert.equal(authorization, 'Bearer stored-theme-key');
});

test('.env API key overrides an encrypted model key without attempting to decrypt it', async () => {
  const previous = process.env.TEST_ENV_MODEL_KEY;
  process.env.TEST_ENV_MODEL_KEY = 'env-model-key';
  let authorization = null;
  const factory = new HarnessFactory({
    baseUrl: 'https://api.example/v1', apiKey: '', model: 'test-model', timeoutMs: 5_000,
  }, async (_url, options) => {
    authorization = options.headers.Authorization;
    return new Response(JSON.stringify(responsePayload({ text: 'ok' })), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }, null, {
    decrypt: () => { throw new Error('must not decrypt when env key is set'); },
  });
  try {
    const harness = factory.forTheme({
      model: 'test-model',
      apiKeyEnv: 'TEST_ENV_MODEL_KEY',
      apiKeyEncrypted: 'ENC:server-ciphertext',
    });
    await harness.run({ messages: [{ role: 'user', content: 'ping' }], tools: [] });
    assert.equal(authorization, 'Bearer env-model-key');
  } finally {
    if (previous === undefined) delete process.env.TEST_ENV_MODEL_KEY;
    else process.env.TEST_ENV_MODEL_KEY = previous;
  }
});

test('Responses function calls stop after a tool locks the first valid result', async () => {
  let requestCount = 0;
  const harness = new ResponsesApiHarness({
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'test-key',
    model: 'deepseek-chat',
    fetchImpl: async () => {
      requestCount += 1;
      return new Response(JSON.stringify(responsePayload({
        calls: [{
          callId: 'call-1',
          name: 'query_indicator',
          args: { indicatorId: '2' },
        }],
      })), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const result = await harness.run({
    messages: [{ role: 'user', content: '查询含税销售金额' }],
    tools: [],
    executeTool: async () => ({
      summary: '锁定结果',
      finalMessage: '含税销售金额合计 100',
      stopAgent: true,
    }),
  });

  assert.equal(requestCount, 1);
  assert.equal(result.content, '含税销售金额合计 100');
  assert.equal(result.stoppedByResultLock, true);
});

test('Responses harness forwards images to the model and redacts image bytes from audit logs', async () => {
  let capturedBody = null;
  let auditRecord = null;
  const harness = new ResponsesApiHarness({
    baseUrl: 'https://models.example/v1',
    apiKey: 'test-key',
    model: 'vision-model',
    onCall: async (record) => { auditRecord = record; },
    fetchImpl: async (_url, options) => {
      capturedBody = JSON.parse(options.body);
      return new Response(JSON.stringify(responsePayload({ text: '识别到图表' })), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  const dataUrl = 'data:image/png;base64,c2Vuc2l0aXZlLWltYWdl';
  await harness.run({
    messages: [{ role: 'user', content: '请描述附件图片' }],
    tools: [],
    inputImages: [{ name: 'chart.png', mimeType: 'image/png', dataUrl }],
  });
  const userContent = capturedBody.input.find((item) => item.role === 'user').content;
  assert.deepEqual(userContent[1], { type: 'input_image', image_url: dataUrl, detail: 'auto' });
  assert.doesNotMatch(JSON.stringify(auditRecord.messages), /sensitive-image/);
  assert.match(JSON.stringify(auditRecord.messages), /image payload omitted/);
});

test('model provider errors retain safe upstream diagnostics for the stream UI', async () => {
  const harness = new ResponsesApiHarness({
    baseUrl: 'https://models.example/v1',
    apiKey: 'test-key',
    model: 'example-model',
    fetchImpl: async () => new Response(JSON.stringify({
      error: { message: 'Free quota exhausted. Please add funds.' },
    }), { status: 403, headers: { 'Content-Type': 'application/json' } }),
  });
  await assert.rejects(
    harness.run({ messages: [{ role: 'user', content: 'ping' }], tools: [] }),
    (error) => error.code === 'MODEL_PROVIDER_ERROR'
      && error.statusCode === 403
      && /Free quota exhausted/.test(error.providerDetail)
      && /免费额度已用尽/.test(error.message),
  );
});

test('harness stops immediately on a terminal configuration error', async () => {
  let requestCount = 0;
  const harness = new ResponsesApiHarness({
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'test-key',
    model: 'deepseek-chat',
    fetchImpl: async () => {
      requestCount += 1;
      return new Response(JSON.stringify(responsePayload({
        calls: [{
          callId: 'call-1',
          name: 'query_indicator',
          args: { indicatorId: '2' },
        }],
      })), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const result = await harness.run({
    messages: [{ role: 'user', content: '测试' }],
    tools: [],
    executeTool: async () => {
      const error = new Error('请补齐主题提示词或字段白名单');
      error.terminal = true;
      throw error;
    },
  });

  assert.equal(requestCount, 1);
  assert.equal(result.content, '请补齐主题提示词或字段白名单');
  assert.equal(result.stoppedByTerminalError, true);
});

test('harness forwards an external cancellation signal to model requests', async () => {
  let capturedSignal = null;
  const controller = new AbortController();
  const harness = new ResponsesApiHarness({
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'test-key',
    model: 'deepseek-chat',
    fetchImpl: async (_url, options) => {
      capturedSignal = options.signal;
      return new Response(JSON.stringify(responsePayload({ text: 'ok' })), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  await harness.chat([], [], {
    signal: controller.signal,
  });

  assert.ok(capturedSignal);
  assert.equal(capturedSignal.aborted, false);
  controller.abort();
  assert.equal(capturedSignal.aborted, true);
});

function harnessReplyingWith(status, body) {
  return new ResponsesApiHarness({
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'test-key',
    model: 'deepseek-chat',
    fetchImpl: async () => new Response(body, {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  });
}

async function chatErrorMessage(status, body) {
  try {
    await harnessReplyingWith(status, body).chat([{ role: 'user', content: '测试' }]);
    return null;
  } catch (error) {
    return error.message;
  }
}

test('provider failures are translated into actionable configuration guidance', async () => {
  const insufficient = await chatErrorMessage(
    402,
    JSON.stringify({ error: { message: 'Insufficient Balance (request_id: abc-123)' } }),
  );
  assert.match(insufficient, /HTTP 402/);
  assert.match(insufficient, /余额不足/);
  assert.match(insufficient, /模型管理/);
  // 上游原始信息保留下来，方便管理员排查。
  assert.match(insufficient, /Insufficient Balance/);
  assert.match(insufficient, /abc-123/);

  assert.match(await chatErrorMessage(401, '{}'), /API Key 无效/);
  assert.match(await chatErrorMessage(404, '{}'), /Base URL 和模型名/);
  assert.match(await chatErrorMessage(429, '{}'), /稍后重试/);
  assert.match(await chatErrorMessage(503, '{}'), /暂时不可用/);
});

test('provider mismatch errors explain model and endpoint compatibility', async () => {
  const message = await chatErrorMessage(
    400,
    JSON.stringify({ error: { message: 'Model id : deepseek-ai/DeepSeek-V4.1-Flash , has no provider supported' } }),
  );
  assert.match(message, /没有可用的该模型 provider/);
  assert.match(message, /Base URL/);
  assert.match(message, /工具调用/);
});

test('provider failures keep the HTML base-url diagnosis and truncate long details', async () => {
  const html = await chatErrorMessage(404, '<!DOCTYPE html><html><body>gateway</body></html>');
  assert.match(html, /HTML 页面/);

  const long = await chatErrorMessage(
    500,
    JSON.stringify({ error: { message: 'x'.repeat(400) } }),
  );
  assert.ok(long.length < 400);
  assert.match(long, /\.\.\./);
});


test('local rule runtime with metadata-only catalog never calls removed indicator tools', async () => {
  const { RuleBasedHarness } = await import('../src/harness.js');
  const calls = [];
  const result = await new RuleBasedHarness().run({
    messages: [{ role: 'user', content: '销售额是多少' }],
    tools: [], metadata: { sourceMode: 'local' },
    executeTool: async (name) => { calls.push(name); throw new Error('unavailable tool'); },
  });
  assert.deepEqual(calls, []);
  assert.match(result.content, /业务数据集/);
  assert.deepEqual(result.trace, []);
});
