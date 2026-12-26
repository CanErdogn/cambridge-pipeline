# Putting the sign-in version online

You need a Firebase project (accounts and storage), a Vercel project (the website) and, for the coach, an Anthropic API key.

## 1. Firebase
1. Create a project at https://console.firebase.google.com. The free Spark plan is enough and needs no card.
2. Open **Authentication**, press **Get started**, and turn on **Google** under **Sign-in method**.
3. Open **Firestore Database** and create a database in production mode. Keep the name `(default)`.
4. In its **Rules** tab, replace everything with the contents of `firestore.rules` and press **Publish**. This is what keeps accounts apart, so don't skip it.
5. In **Project settings**, under **Your apps**, add a web app. Copy `apiKey`, `authDomain`, `projectId` and `appId` into `firebase-config.json` and commit it. These values are public by design; the rules protect the data.

## 2. Vercel
1. Merge this branch into `main` first, because Vercel publishes `main`. Then import the repository at https://vercel.com/new. `vercel.json` already holds the settings.
2. For the coach, flyer reading and live search, add `ANTHROPIC_API_KEY` under **Environment Variables**. Without it the rest still works.
3. Deploy, then copy the site's address.
4. Back in Firebase, open **Authentication > Settings > Authorized domains** and add that address without `https://`.

## Costs
Claude requests are billed to the key's owner. Each account gets 25 a day (`DAILY_LIMIT` changes that), but anyone with a Google account can sign up, so also set a monthly spend limit in the Anthropic Console. `ANTHROPIC_MODEL` changes the model; the default is `claude-opus-5-6`, which needs 30-day data retention at Anthropic.

## Privacy
Accounts can't read each other's data. Whoever owns the Firebase project can open the database, and the sign-in page says so.

## Working on it
- `npm run dev` runs everything locally with a fake Google account. `npm test` runs the checks. Both need Java 25 for the Firebase emulators.
- The site is built from the same `index.html` as the Claude artifact. `scripts/build.mjs` swaps the parts that differ and stops if one no longer matches.
- Events come from https://calendar.mit.edu, filtered in `lib/mit-events.js`. Each person's own flyers and finds are added on top.
