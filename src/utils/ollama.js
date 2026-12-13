import { LLM_MODEL, LLM_TEMPERATURE, OLLAMA_BASE_URL } from '../config/settings.js';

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
  const baseUrl = process.env.OLLAMA_BASE_URL ?? OLLAMA_BASE_URL;
  const apiKey = process.env.OLLAMA_API_KEY ?? '';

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
        throw new Error(`Ollama request failed (${response.status}): ${detail}`);
      }

      const payload = await response.json();
      const content = payload.message?.content ?? payload.choices?.[0]?.message?.content;
      if (typeof content !== 'string') {
        throw new Error('Ollama response did not contain message content');
      }
      return { content };
    },
  };
}

export async function ollamaChat({ model, messages, host = 'https://ollama.com', apiKey = '' }) {
  const response = await fetch(`${host.replace(/\/+$/, '')}/api/chat`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({ model, messages, stream: false }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Ollama request failed (${response.status}): ${detail}`);
  }

  const payload = await response.json();
  const content = payload.message?.content;
  if (typeof content !== 'string') {
    throw new Error('Ollama response did not contain message content');
  }
  return content;
}
