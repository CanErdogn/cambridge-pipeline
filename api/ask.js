// Claude for signed-in people: the coach, flyer reading and live event search.
// Replies as one JSON object per line: {text} pieces, then {done} or {error}.
import Anthropic from '@anthropic-ai/sdk';
import { HttpError, countRequest, requireUser } from '../lib/account.js';

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-5-6';
const MAX_CHARS = 40_000;
const MAX_MESSAGES = 14;
const MAX_IMAGE = 4_000_000;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

function readRequest(body) {
  const bad = (message) => new HttpError(400, 'bad_request', message);
  const messages = body?.messages;
  if (!Array.isArray(messages) || !messages.length || messages.length > MAX_MESSAGES) throw bad('Bad message list.');
  let chars = 0;
  for (const m of messages) {
    if (!['user', 'assistant'].includes(m?.role) || typeof m.content !== 'string' || !m.content) throw bad('Bad message.');
    chars += m.content.length;
  }
  if (chars > MAX_CHARS) throw bad('That is too long. Shorten it and try again.');
  if (messages.at(-1).role !== 'user') throw bad('The last message must be yours.');

  const out = messages.map(({ role, content }) => ({ role, content }));
  while (out[0].role !== 'user') out.shift();
  const { image } = body;
  if (image) {
    if (!IMAGE_TYPES.includes(image.type) || typeof image.data !== 'string' || image.data.length > MAX_IMAGE) {
      throw bad('That image cannot be used.');
    }
    const last = out.at(-1);
    last.content = [
      { type: 'image', source: { type: 'base64', media_type: image.type, data: image.data } },
      { type: 'text', text: last.content },
    ];
  }
  return { messages: out, webSearch: body.webSearch === true };
}

async function answer({ messages, webSearch }, send, signal) {
  const client = new Anthropic();
  let container;
  // A long web search can pause; sending the turn back lets it carry on.
  for (let turn = 0; turn < 4; turn++) {
    const stream = client.beta.messages.stream(
      {
        model: MODEL,
        max_tokens: 16_000,
        output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        ...(webSearch && { tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 6 }] }),
        ...(container && { container }),
        messages,
      },
      { signal },
    );
    stream.on('text', (text) => send({ text }));
    const reply = await stream.finalMessage();
    if (reply.stop_reason === 'refusal') throw new HttpError(200, 'refused', 'Claude declined to answer that one.');
    if (reply.stop_reason !== 'pause_turn') return;
    container = reply.container?.id;
    messages.push({ role: 'assistant', content: reply.content });
  }
}

function explain(error) {
  if (error instanceof HttpError) return { code: error.code, message: error.message };
  if (error instanceof Anthropic.RateLimitError) return { code: 'rate_limited', message: 'Claude is busy. Try again in a minute.' };
  if (error instanceof Anthropic.AuthenticationError) return { code: 'not_configured', message: 'The app\'s Claude key is not working.' };
  if (error instanceof Anthropic.APIConnectionError) return { code: 'unreachable', message: 'Could not reach Claude. Try again.' };
  return { code: 'failed', message: 'Something went wrong. Try again.' };
}

export default async function handler(req, res) {
  const gone = new AbortController();
  res.on('close', () => gone.abort());
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'bad_method', 'Use POST.');
    const user = await requireUser(req);
    const request = readRequest(req.body);
    if (!process.env.ANTHROPIC_API_KEY) throw new HttpError(503, 'not_configured', 'Claude is not turned on for this app yet.');
    await countRequest(user);
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
    await answer(request, (line) => res.write(JSON.stringify(line) + '\n'), gone.signal);
    res.end(JSON.stringify({ done: true }) + '\n');
  } catch (error) {
    if (gone.signal.aborted) return;
    if (!(error instanceof HttpError)) console.error('ask failed:', error.name, error.status || '');
    const problem = { error: explain(error) };
    if (res.headersSent) return res.end(JSON.stringify(problem) + '\n');
    res.writeHead(error.status || 500, { 'content-type': 'application/json' });
    res.end(JSON.stringify(problem));
  }
}
