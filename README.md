# PLX guild loot

## Loot reservations

The guild loot app lives at `/loot/`. Discord sign-in requests the `guilds` scope. The `verify-guild-member` Supabase Edge Function checks the Discord account and PLX server ID `1569660856642441307` before adding a person to the guild roster. Officers create and edit raid or dungeon events, open one event for reservations, close it afterward, record loot awards, and export a CSV. The old public roster page and officer approval flow are removed. Members set their WoW character and class in My menu and can review closed event history.

The Guild Roster page at `/loot/roster/` has Members and Loot Priority Tracker tabs. Everyone in the guild can view the order. Only the developer account linked to Discord user ID `110915760951459840` can randomize it once or manually reorder it. Priority persists across events. On an open event, an officer uses **Award drop** for the highest eligible reserver and confirms the award. The database marks the reservation awarded and moves its winner to the bottom in one transaction. Other members keep their relative order. The database also enforces reserve limits and the one-open-event rule.

The main loot page highlights the open event above the upcoming and past event list. Officers create events on the separate `/loot/new/` page; the selected event's edit, status, export, and owner-only delete controls stay on the main page. Officers can change an instance before any award; doing so clears that event's old items and unawarded reservations, then copies any cached loot for the new instance. Once confirmed loot has been imported, members browse it in collapsible boss groups and reserve from there. An event with no imported items shows a catalog status instead of an empty search field. The developer can start Everloot sync from that empty state. Instance suggestions start after a short pause and are cached in the browser for ten minutes.

To enable it on the existing Supabase project:

1. Apply the SQL files in `supabase/migrations/` in timestamp order.
2. Deploy the `verify-guild-member` Edge Function with JWT verification enabled. The developer account is already bootstrapped on the existing project; for a fresh project, promote the verified guild member by SQL after checking their Discord identity.
3. Deploy the site. The existing `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are also needed by the Netlify functions at runtime. Everloot item lookup works without an API key. Optionally set `EVERLOOT_API_KEY` in Netlify to raise Everloot's limits; keep it server-side.

If Discord shows **Unknown Application**, update Authentication → Sign In / Providers → Discord in the hosted Supabase project with the current Discord application's Client ID and matching Client Secret. Add `https://kqzburihdwxizwtkbtmw.supabase.co/auth/v1/callback` to that Discord application's OAuth2 redirects. These hosted credentials are not set by `supabase/config.toml` or the PLX frontend.

Only the developer can add or remove available items. In Catalog maintenance, the developer can autocomplete an Everloot instance name for **Sync observed boss drops**. The sync uses Everloot's instance extId as its Map.db map ID, counts public encounter reports by encounter ID, and separately checks three-install agreement for boss names and creature IDs. Kills and wipes both count as encounter reports. Confirmed bosses appear even when their creature ID or drops are still unknown; NPC pictures appear when Everloot provides an icon. The database saves bosses, item names, and pictures by instance, and new events copy this catalog automatically. A later explicit sync adds newly confirmed drops without removing old items or changing reservations. Everloot's game-file boss lists are marked unconfirmed and do not become reservable drops. The developer can also search for a player-recorded item and assign its boss manually when needed. Officers never maintain items. Members never use item IDs. The app does not use ForeverDB or DungeonJournal data.

The instance field accepts any dungeon or raid name and suggests matching Everloot instance names alongside previously created names. The app will not present unverified boss drops as reservable loot. Blizzard's published [new dungeon overview](https://worldofwarcraft.blizzard.com/en-us/news/24301455/) covers new content only; it is not used as a complete Forever dungeon catalog.

For local item lookup testing, run through Netlify Dev so `/.netlify/functions/everloot-item` is available. The plain Vite dev server does not serve Netlify Functions. Add `http://localhost:8888/**` to the Supabase Auth redirect allowlist if your hosted project does not already allow it. For a credential-free UI sample, build with `node node_modules/vite/bin/vite.js build --mode preview --configLoader runner` and serve `dist` with `node scripts/local-preview.mjs`, then open `/loot/?demo=1`.

## PlxTogether

The installation guide is served at `/plxtogether/`. Addon source and tests live in `addons/PlxTogether`.

Pushing addon or packaging-workflow changes to `main` automatically runs the **PlxTogether friends package** workflow to test, build, and publish the single friends download. A `plxtogether-v0.5.0` tag push or manual workflow run also works. Runs are serialized to avoid simultaneous uploads. The package contains PlxTogether, the checksum-verified Questie 12.0.4 + QuestieDB 1.0.5 package, matching upstream source archives, notices, and a Windows installer. The download button links directly to the release asset and works without JavaScript or GitHub API access; an optional API request only adds the exact size. Netlify deploys the guide with the existing site build.

Build locally from a network-enabled PowerShell terminal with `./addons/PlxTogether/Build-Friends-Bundle.ps1`. Output goes to the ignored `addons/PlxTogether/dist` folder. Pass `-QuestieZip` to reuse an already downloaded official ZIP; its SHA256 is still checked. No large Questie archives are committed to Git.

Hero artwork: “Orgrimmar: Horde Territory” by Leonardo a.C., featured by Blizzard in its community fan-art spotlight.

## Local setup

Copy `.env.example` to `.env`, add the project URL and publishable key, run `npm install`, and run `npm run dev`. Use Netlify Dev to test catalog functions locally. Keep service-role keys out of the frontend.

## Netlify

Import this folder as a new site. Netlify reads `netlify.toml`. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` under Site configuration → Environment variables, then deploy.

Guild loot and roster data require verified Discord membership.

## Namecheap domain

In Netlify, open Domain management → Add a domain you already own. Netlify will show the exact DNS records. In Namecheap Advanced DNS, add those records (typically an ALIAS/A record for the apex and a CNAME for `www`). Enable Netlify-managed HTTPS after DNS resolves.
