import {
  LLM_MODEL,
  LLM_PROVIDER,
  LLM_TEMPERATURE,
  OLLAMA_BASE_URL,
  OPENROUTER_BASE_URL,
} from '../config/settings.js';

function endpointFor(baseUrl) {
  const normalized = baseUrl.replace(/\/+$/, '');
  if (normalized.endsWith('/v1')) {
    return `${normalized}/chat/completions`;
  }
  return `${normalized}/api/chat`;
}

export function getLLM() {
  const model = process.env.LLM_MODEL ?? LLM_MODEL;
  const temperature = Number.parseFloat(process.env.LLM_TEMPERATURE ?? String(LLM_TEMPERATURE));
  const provider = (process.env.LLM_PROVIDER ?? LLM_PROVIDER).toLowerCase();
  const isOpenRouter = provider === 'openrouter';
  const baseUrl = isOpenRouter
    ? (process.env.OPENROUTER_BASE_URL ?? OPENROUTER_BASE_URL)
    : (process.env.OLLAMA_BASE_URL ?? OLLAMA_BASE_URL);
  const apiKey = isOpenRouter
    ? (process.env.OPENROUTER_API_KEY ?? process.env.OLLAMA_API_KEY ?? '')
    : (process.env.OLLAMA_API_KEY ?? '');

  return {
    async invoke(messages) {
      const response = await fetch(endpointFor(baseUrl), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          messages,
          temperature,
          stream: false,
        }),
      });

      if (!response.ok) {
        const detail = await response.text();
        throw new Error(`${isOpenRouter ? 'OpenRouter' : 'Ollama'} request failed (${response.status}): ${detail}`);
      }

      const payload = await response.json();
      const content = payload.message?.content ?? payload.choices?.[0]?.message?.content;
      if (typeof content !== 'string') {
        throw new Error(`${isOpenRouter ? 'OpenRouter' : 'Ollama'} response did not contain message content`);
      }
      return { content };
    },
  };
}

export async function ollamaChat({ model, messages, host = 'https://ollama.com', apiKey = '' }) {
  const normalizedHost = host.replace(/\/+$/, '');
  const isOpenRouter = normalizedHost.includes('openrouter.ai');
  const endpoint = isOpenRouter
    ? `${normalizedHost.replace(/\/v1$/, '')}/v1/chat/completions`
    : `${normalizedHost}/api/chat`;
  const headers = {
    'content-type': 'application/json',
    ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
  };
  if (isOpenRouter) {
    headers['http-referer'] = 'http://localhost';
  }
  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model, messages, stream: false }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`${isOpenRouter ? 'OpenRouter' : 'Ollama'} request failed (${response.status}): ${detail}`);
  }

  const payload = await response.json();
  const content = isOpenRouter
    ? payload.choices?.[0]?.message?.content
    : payload.message?.content;
  if (typeof content !== 'string') {
    throw new Error('Ollama response did not contain message content');
  }
  return content;
}
