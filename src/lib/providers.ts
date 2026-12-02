import { promises as fs } from 'node:fs';
import path from 'node:path';
import { generationSignal } from './generationContext';

export function redact(value: string): string {
  let result = value.replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]').replace(/sk-[A-Za-z0-9_.-]+/g, '[REDACTED]');
  for (const key of ['DEEPSEEK_API_KEY', 'QWEN_API_KEY', 'GEMINI_API_KEY', 'GAMEFORGE_ACCESS_TOKEN']) {
    const secret = process.env[key];
    if (secret) result = result.split(secret).join('[REDACTED]');
  }
  return result;
}

export function parseModel(value: string) {
  const match = /^(deepseek|qwen)\/([\w./:-]{1,150})$/.exec(value);
  if (!match || match[2].includes('..') || match[2].includes('://')) throw new Error('Unsupported model identifier');
  return { provider: match[1] as 'deepseek' | 'qwen', model: match[2] };
}

export function cleanJson(text: string): unknown {
  return JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
}

export function providerConfig(model: string) {
  const parsed = parseModel(model);
  const prefix = parsed.provider.toUpperCase();
  const key = process.env[`${prefix}_API_KEY`];
  if (!key) throw new Error(`${prefix}_API_KEY is not configured`);
  const base = (process.env[`${prefix}_BASE_URL`] || (parsed.provider === 'deepseek' ? 'https://api.deepseek.com' : 'https://dashscope.aliyuncs.com/compatible-mode/v1')).replace(/\/$/, '');
  return { ...parsed, key, base };
}

export function configuredModels() {
  const text = [];
  const image = [];
  if (process.env.QWEN_API_KEY) {
    text.push('qwen/qwen4-max');
    image.push(process.env.GAMEFORGE_IMAGE_MODEL || 'qwen/qwen-image-3.0');
  }
  if (process.env.DEEPSEEK_API_KEY) text.push('deepseek/deepseek-flash', 'deepseek/deepseek-v4-pro');
  if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) {
    text.push('gemini-3-flash-preview', 'gemini-2.5-flash');
    image.push('gemini-2.5-flash-image');
  }
  return { text, image, defaultText: process.env.GAMEFORGE_TEXT_MODEL || text[0] || 'gemini-3-flash-preview', defaultImage: image[0] || 'gemini-2.5-flash-image' };
}

async function requestProvider(model: string, endpoint: string, body: object, signal?: AbortSignal) {
  signal=signal||generationSignal();
  signal?.throwIfAborted();
  const config = providerConfig(model);
  const timeout = AbortSignal.timeout(Number(process.env.MODEL_TIMEOUT_MS || 600000));
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await fetch(`${config.base}/${endpoint}`, {
    method: 'POST', headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, model: config.model }), signal: requestSignal,
  });
  if (!response.ok) {
    // Only two whitelisted fields; never relay provider headers or a raw body.
    const failure=await response.json().catch(()=>null);
    const detail=failure?.error||failure;
    const code=typeof detail?.code==='string'?detail.code.replace(/[^\w.-]/g,'').slice(0,80):'';
    const message=typeof detail?.message==='string'?redact(detail.message).replace(/\s+/g,' ').slice(0,240):'';
    throw new Error(`${config.provider} request failed (${response.status}${code?', '+code:''})${message?': '+message:'; check model availability and account quota'}`);
  }
  return { response, signal: requestSignal };
}

export async function providerRequest(model: string, endpoint: string, body: object, signal?: AbortSignal) {
  const { response } = await requestProvider(model, endpoint, body, signal);
  return response.json();
}

async function streamedCompletion(response: Response, signal: AbortSignal) {
  if (!response.body) throw new Error('Model returned no response stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '', lines: string[] = [], eventSize = 0, answer = '', finish: string | null = null;
  let usage: unknown = null, done = false;
  const event = () => {
    const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
    const failed = lines.some(line => /^event:\s*error\s*$/.test(line));
    lines = [];
    eventSize = 0;
    if (!data) return;
    if (data.trim() === '[DONE]') { done = true; return; }
    let chunk;
    try { chunk = JSON.parse(data); } catch { throw new Error('Model returned malformed streaming JSON'); }
    if (failed || chunk.error) {
      const detail = chunk.error || chunk;
      const message = typeof detail.message === 'string' ? redact(detail.message).replace(/\s+/g, ' ').slice(0, 240) : 'provider stream failed';
      throw new Error('Model stream failed: ' + message);
    }
    const choice = chunk.choices?.find((value: {index?: number}) => value.index === 0) ?? chunk.choices?.[0];
    if (typeof choice?.delta?.content === 'string') answer += choice.delta.content;
    if (typeof choice?.finish_reason === 'string') finish = choice.finish_reason;
    if (chunk.usage) usage = chunk.usage;
  };
  const consume = (eof = false) => {
    let index: number;
    while (!done && (index = pending.search(/[\r\n]/)) !== -1) {
      if (!eof && pending[index] === '\r' && index === pending.length - 1) break;
      const line = pending.slice(0, index);
      pending = pending.slice(index + (pending[index] === '\r' && pending[index + 1] === '\n' ? 2 : 1));
      if (line === '') event();
      else {
        lines.push(line);
        eventSize += line.length;
        if (eventSize > 1_048_576) throw new Error('Model streaming event exceeded size limit');
      }
    }
    if (!done && pending.length + eventSize > 1_048_576) throw new Error('Model streaming event exceeded size limit');
  };
  const abort = () => { void reader.cancel(signal.reason).catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    while (!done) {
      const part = await reader.read();
      signal.throwIfAborted();
      pending += decoder.decode(part.value, { stream: !part.done });
      consume(part.done);
      if (part.done) break;
    }
    if (finish === 'length') throw new Error('Model output was truncated at max_tokens; raise GAMEFORGE_MAX_TOKENS or simplify the request');
    if (!done || !finish) throw new Error('Model response stream ended before completion');
    if (finish !== 'stop') throw new Error('Model response did not complete successfully (' + redact(finish).slice(0, 80) + ')');
    if (!answer.trim()) throw new Error('Model returned no text');
    return { answer: answer.trim(), usage, finish };
  } finally {
    signal.removeEventListener('abort', abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function complete(opts: { model: string; prompt: string; image?: {mimeType: string; data: string}; signal?: AbortSignal; json?: boolean }) {
  const content = opts.image ? [{ type: 'text', text: opts.prompt }, { type: 'image_url', image_url: { url: `data:${opts.image.mimeType};base64,${opts.image.data}` } }] : opts.prompt;
  // v4-pro has no image input; DeepSeek's vision model is flash (V4.1).
  const model = opts.image && opts.model === 'deepseek/deepseek-v4-pro' ? 'deepseek/deepseek-flash' : opts.model;
  // Thinking is on for every call: planning before writing is most of the quality. Reasoning tokens share
  // max_tokens, so the budget is far above the old 16k (the API allows up to 384K).
  const { response, signal } = await requestProvider(model, 'chat/completions', {
    messages: [{role: 'user', content}], max_tokens: Number(process.env.GAMEFORGE_MAX_TOKENS || 64000), stream: true,
    stream_options: { include_usage: true },
    ...(opts.json ? {response_format:{type:'json_object'}}:{}),
    ...(model.startsWith('qwen/') ? { enable_thinking: true } : { thinking: { type: 'enabled' }, reasoning_effort: process.env.GAMEFORGE_REASONING_EFFORT || 'high' }),
  }, opts.signal);
  const data = await streamedCompletion(response, signal);
  const directory = process.env.GAMEFORGE_DATA_DIR;
  if (directory) {
    await fs.mkdir(directory, {recursive: true});
    await fs.appendFile(path.join(directory, 'provider-usage.jsonl'), JSON.stringify({at: new Date().toISOString(), model, usage: data.usage, finish: data.finish, cost: null})+'\n');
  }
  return data.answer;
}
