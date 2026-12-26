# cambridge-pipeline

For all to use to improve their social life.

A personal dating app for life around MIT and Harvard, built as a Claude artifact (single `index.html`).

- **Tonight:** detailed, zoomable street map of Cambridge (from City of Cambridge GIS open data) with numbered pins for upcoming events from a Google Calendar ("MIT picks") and standing spots; next-up poster card, day-by-day timeline, flyer screenshot to calendar event, live ranked event search.
- **People:** pipeline board (Met → Talking → Date set → Dated → Seeing), overdue nudges, which places lead to dates.
- **Coach:** self-audit ranked by leverage, and a blunt chat coach that drafts messages for you to send yourself.

## Setup
Open `index.html` as a Claude artifact. Set `PICKS` in `index.html` to the ID of a Google Calendar you own that holds your event picks, and allow the Google Calendar connector when the page asks.

## Website with accounts
The same app also builds as a normal website where people sign in with Google and get a private account. See [SETUP.md](SETUP.md).

## Files
- `index.html` – the whole app. Uses the Claude artifact runtime (`claude.use('sample' | 'mcp' | 'db' | 'user')`).
- `build_map.py` – builds `basemap.json` (simplified streets, buildings, parks, water, T stops) from https://github.com/cambridgegis/cambridgegis_data. Needs `shapely`.
- `basemap.json` – the baked basemap, embedded into `index.html`.

Map data: City of Cambridge GIS.
