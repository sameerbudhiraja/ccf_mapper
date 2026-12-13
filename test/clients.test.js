import test from 'node:test';
import assert from 'node:assert/strict';
import { getLLM } from '../src/utils/ollama.js';
import { PageIndexClient } from '../src/utils/pageindex.js';

test('Ollama client supports the configured OpenAI-compatible endpoint and bearer token', async () => {
  const originalFetch = globalThis.fetch;
  const originalBaseUrl = process.env.OLLAMA_BASE_URL;
  const originalModel = process.env.LLM_MODEL;
  const originalApiKey = process.env.OLLAMA_API_KEY;
  let request;
  process.env.OLLAMA_BASE_URL = 'http://localhost:11434/v1/';
  process.env.LLM_MODEL = 'test-model';
  process.env.OLLAMA_API_KEY = 'test-token';
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return new Response(JSON.stringify({ choices: [{ message: { content: '[]' } }] }));
  };
  try {
    const response = await getLLM().invoke([{ role: 'user', content: 'test' }]);
    assert.deepEqual(response, { content: '[]' });
    assert.equal(request.url, 'http://localhost:11434/v1/chat/completions');
    assert.equal(request.options.headers.authorization, 'Bearer test-token');
    assert.equal(JSON.parse(request.options.body).model, 'test-model');
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries({
      OLLAMA_BASE_URL: originalBaseUrl,
      LLM_MODEL: originalModel,
      OLLAMA_API_KEY: originalApiKey,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('PageIndex client calls the document metadata endpoint with its API key', async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return new Response(JSON.stringify({ status: 'completed', pageNum: 12 }));
  };
  try {
    const document = await new PageIndexClient('test-key').getDocument('pi-test');
    assert.deepEqual(document, { status: 'completed', pageNum: 12 });
    assert.equal(request.url, 'https://api.pageindex.ai/doc/pi-test/metadata/');
    assert.equal(request.options.headers.api_key, 'test-key');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
