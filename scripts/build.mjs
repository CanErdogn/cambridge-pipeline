// Builds the standalone site (dist/) from the same index.html the Claude artifact uses.
// Every change below must match exactly once, so an edit to index.html that breaks one
// stops the build instead of shipping a half-changed page.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const emulators = process.argv.includes('--emulators');

const config = emulators
  ? { apiKey: 'demo', authDomain: 'demo-cambridge.firebaseapp.com', projectId: 'demo-cambridge', appId: 'demo' }
  : JSON.parse(read('firebase-config.json'));
const missing = Object.entries(config).filter(([, v]) => !v || v.startsWith('PASTE_')).map(([k]) => k);
if (missing.length) {
  console.error(`firebase-config.json still needs: ${missing.join(', ')}. See SETUP.md.`);
  process.exit(1);
}

let page = read('index.html');
function swap(from, to) {
  const hits = page.split(from).length - 1;
  if (hits !== 1) throw new Error(`Expected one match, found ${hits}: ${from.slice(0, 90)}`);
  page = page.replace(from, () => to);
}

/* Words written for one person */
swap('value="MIT and Harvard grad students and alumni, ambitious, athletic and sporty; club sports socials, ski trips, races, mixers, parties, openings, socials with time to talk; under 30 min from Kendall"',
  'value="MIT and Harvard social events with time to talk, under 30 min from Kendall"');
swap("Nothing on MIT picks in the next three weeks.", 'Nothing coming up in the next three weeks.');
swap('Your MIT picks calendar shows here once the Google Calendar connection is allowed.', 'Loading events…');
swap("label:'MIT picks'", "label:'Coming up'");
swap('Add to MIT picks', 'Add to my events');
swap("toast('Added to MIT picks')", "toast('Added to your events')");
swap('Your MIT picks show here once the calendar loads.', 'Your picks show here once events load.');
swap('Women notice shoes.', 'People notice shoes.');
swap("what she's into", "what they're into");
swap('UPCOMING ON HIS MIT PICKS CALENDAR', 'UPCOMING EVENTS IN THE APP');
swap('HIS STANDING SPOTS', 'STANDING SPOTS IN THE APP');
swap("HIS MESSAGE:\\n", "THEIR MESSAGE:\\n");
swap('He is a grad student at MIT, dating in the MIT/Harvard/Boston scene, and wants a serious long-term partner. Be blunt',
  'They are dating around MIT, Harvard and Boston. You do not know their gender, who they date or what they are looking for unless they say, so do not assume; ask when it changes the advice. Be blunt');
swap('when you recommend one of his standing spots or calendar picks', 'when you recommend a spot or event from the app');
swap('in his voice for him to send himself', 'in their voice for them to send themselves');
swap('respect the women he talks about and steer him off anything that would hurt his reputation in a small campus scene. If his filters are working against his own goal, tell him. Reply in the language he writes in.',
  'respect the people they talk about and steer them off anything that would hurt their reputation in a small campus scene. If their filters are working against their own goal, tell them. Reply in the language they write in.');
swap("'He liked: '", "'They liked: '");
swap("'He did not want: '", "'They did not want: '");
swap('It started from what you told me, and your taps move it from there.', 'It started almost neutral, and your taps move it from there.');
swap('the tick is where it started from your stated taste.', 'the tick is where it started.');
swap('Prior only (your stated taste)', 'Starting point only');
swap('Private to you, synced across your devices.', 'Saved to your account.');

/* A new person starts close to neutral instead of from one person's taste */
{
  const prior = /const W0=\{[^}]+\};/;
  if (!prior.test(page)) throw new Error('Could not find the starting taste (W0).');
  page = page.replace(prior, 'const W0={...Object.fromEntries(FK.map(k=>[k,0])),mingle:.3,talk:-.2};');
}

/* Events come from a long public feed, so each person sees their best matches */
swap("let watching=null;", `let watching=null,allPicks=[];
const bestFor=l=>{const kept=l.filter(p=>p.own||fbOf(p.title)>0),rest=l.filter(p=>!kept.includes(p)).map(p=>[score(featOf(p)),p]).sort((a,b)=>b[0]-a[0]).slice(0,30).map(x=>x[1]);
 return [...kept,...rest].sort((a,b)=>new Date(a.start)-new Date(b.start))};`);
swap("return {title:x.summary||'',", "return {own:!!x.own,title:x.summary||'',");
swap('.filter(p=>p.title);\n  buildPins();drawUp();drawSpots()})}', '.filter(p=>p.title);\n  allPicks=picks;picks=bestFor(allPicks);buildPins();drawUp();drawSpots();renderOb()})}');
swap(' const top=rankPicks().slice(0,3);', ' picks=bestFor(allPicks);const top=rankPicks().slice(0,3);');
swap("confetti($('openTaste'))}", "picks=bestFor(allPicks);buildPins();drawUp();confetti($('openTaste'))}");
// Tagging every feed event with Claude for every person would be slow and costly; the word rules cover it.
swap('async function tagMissing(list){', 'async function tagMissing(list){return;');

/* Sign-in goes in front, and the app's own script waits for it */
swap('<body>', `<body>\n${read('web/gate.html')}`);
swap('<button class="ib" id="kb"', '<button class="acctb" id="acct" aria-label="Your account" hidden></button>\n  <button class="ib" id="kb"');
swap('<script>\n{', '<script type="text/plain" id="app-code">\n{');
swap('</body>', '<script src="/app.js"></script>\n</body>');
page = page.replace(/<meta name="claude:search"[^>]*>\n?/, '<meta name="description" content="Events around MIT and Harvard, ranked to your taste.">\n');

const out = new URL('dist/', root);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(new URL('index.html', out), page);
await build({
  entryPoints: [new URL('web/app.js', root).pathname],
  outfile: new URL('app.js', out).pathname,
  bundle: true, minify: true, format: 'iife', target: 'es2022',
  define: { __FIREBASE_CONFIG__: JSON.stringify(config), __EMULATORS__: String(emulators) },
});
console.log(`Built dist/ for ${emulators ? 'the local emulators' : config.projectId}`);
