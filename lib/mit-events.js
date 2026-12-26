// Turns MIT's public calendar feed into the events everyone starts with.
const FEED = 'https://calendar.mit.edu/api/2/events';
const DAYS = 21;
const SKIP_TYPES = /holiday|conferences|seminar|lecture|career|exhibit/i;
const SKIP_TITLES = /\b(closed|closing|deadline|office hours|defense|info(rmation)? session|webinar|no classes|cancel+ed|postponed|board meeting|staff meeting|panel|careers?|book talk|worship|bible|ministry|english class)\b/i;
// January's IAP listings are mostly technical courses, so those need a sign of something social.
const SOCIAL = /danc|sing|music|jam\b|rhythm|improv|comedy|cook|bak(e|ing)|food|wine|tea\b|coffee|chocolate|sail|ski|skat|climb|hik|yoga|sport|game night|chess|craft|ikebana|needlepoint|knit|sew|pottery|ceramic|paint|draw|cultur|film|theat|party|social|mixer|trivia|book club|meetup|language/i;
const COURSE = /^\W*(IAP \d{4} )?[A-Z\d]{1,3}\.[A-Z]*\d+|^\W*(\d+\.\w+)\b|crash course in basics|detection lab/i;

export function toEvents(raw, now = Date.now()) {
  const seen = new Set();
  const out = [];
  for (const { event: e } of raw) {
    const types = (e.filters?.event_types || []).map((t) => t.name);
    if (e.experience === 'virtual' || e.status !== 'live' || e.private) continue;
    if (types.some((t) => SKIP_TYPES.test(t)) || SKIP_TITLES.test(e.title)) continue;
    if (COURSE.test(e.title) || (types.some((t) => /IAP/.test(t)) && !SOCIAL.test(e.title))) continue;
    const next = (e.event_instances || [])
      .map((i) => i.event_instance)
      .filter((i) => new Date(i.end || i.start).getTime() > now)
      .sort((a, b) => new Date(a.start) - new Date(b.start))[0];
    // All-day entries on this feed are mostly exhibits and notices, not things to turn up to.
    if (!next || next.all_day) continue;
    const key = e.title.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const place = [e.location_name, e.room_number, e.address].filter(Boolean).join(', ');
    out.push({
      summary: e.title.trim(),
      start: { dateTime: next.start },
      end: next.end ? { dateTime: next.end } : undefined,
      location: place || e.location || '',
      description: [
        (e.description_text || '').replace(/\s+/g, ' ').trim().slice(0, 320),
        e.ticket_cost,
        e.localist_url,
      ].filter(Boolean).join('\n'),
    });
  }
  return out.sort((a, b) => new Date(a.start.dateTime) - new Date(b.start.dateTime));
}

export async function mitEvents() {
  const page = async (n) => {
    const r = await fetch(`${FEED}?days=${DAYS}&pp=100&page=${n}`, { signal: AbortSignal.timeout(12_000) });
    if (!r.ok) throw new Error(`MIT calendar answered ${r.status}`);
    return r.json();
  };
  const first = await page(1);
  const pages = Math.min(first.page?.total || 1, 6);
  const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, i) => page(i + 2)));
  return toEvents([first, ...rest].flatMap((p) => p.events || []));
}
