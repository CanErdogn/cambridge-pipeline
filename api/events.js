import { mitEvents } from '../lib/mit-events.js';

export default async function handler(req, res) {
  try {
    const events = await mitEvents();
    res.writeHead(200, {
      'content-type': 'application/json',
      'cache-control': 'public, s-maxage=3600, stale-while-revalidate=86400',
    });
    res.end(JSON.stringify({ events }));
  } catch (error) {
    console.error('events failed:', error.message);
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'feed_down', message: 'The MIT calendar is not answering.' } }));
  }
}
