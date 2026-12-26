// Serves dist/ and the api/ functions locally, the way Vercel does.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import ask from '../api/ask.js';
import events from '../api/events.js';

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript' };

export const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/api/events') return events(req, res);
  if (path === '/api/ask') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    try { req.body = JSON.parse(Buffer.concat(chunks)); } catch { req.body = null; }
    return ask(req, res);
  }
  const file = path === '/app.js' ? 'app.js' : 'index.html';
  res.writeHead(200, { 'content-type': TYPES[file.split('.').pop()] });
  res.end(await readFile(new URL(`../dist/${file}`, import.meta.url)));
});

if (process.argv[1] === new URL(import.meta.url).pathname) {
  server.listen(3000, () => console.log('Open http://127.0.0.1:3000'));
}
