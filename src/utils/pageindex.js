import { readFile } from 'node:fs/promises';
import path from 'node:path';

const BASE_URL = 'https://api.pageindex.ai';

export class PageIndexClient {
  constructor(apiKey = process.env.PAGEINDEX_API_KEY) {
    if (!apiKey) throw new Error('PAGEINDEX_API_KEY not found in environment variables.');
    this.apiKey = apiKey;
  }

  async request(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: {
        api_key: this.apiKey,
        ...options.headers,
      },
    });
    if (!response.ok) {
      throw new Error(`PageIndex request failed (${response.status}): ${await response.text()}`);
    }
    return response;
  }

  async submitDocument(filePath) {
    const form = new FormData();
    const bytes = await readFile(filePath);
    form.append('file', new Blob([bytes]), path.basename(filePath));
    form.append('if_retrieval', 'true');
    const response = await this.request(`${BASE_URL}/doc/`, { method: 'POST', body: form });
    return response.json();
  }

  async getDocument(docId) {
    const response = await this.request(`${BASE_URL}/doc/${encodeURIComponent(docId)}/metadata/`);
    return response.json();
  }

  async getTree(docId) {
    const response = await this.request(
      `${BASE_URL}/doc/${encodeURIComponent(docId)}/?type=tree&summary=false`,
    );
    return response.json();
  }

  async chatCompletions(messages, { docId, stream = false } = {}) {
    const response = await this.request(`${BASE_URL}/chat/completions/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        messages,
        stream,
        ...(docId ? { doc_id: docId } : {}),
      }),
    });
    return response.json();
  }

  async *chatCompletionsStream(messages, { docId } = {}) {
    const response = await this.request(`${BASE_URL}/chat/completions/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        messages,
        stream: true,
        ...(docId ? { doc_id: docId } : {}),
      }),
    });

    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const data = line.slice(6);
        if (data === '[DONE]') return;
        try {
          const parsed = JSON.parse(data);
          const content = parsed.choices?.[0]?.delta?.content;
          if (content) yield content;
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
        }
      }
    }
  }
}
