# plx guild roster

## Loot reservations

The guild loot app lives at `/loot/` and uses the site's existing Supabase Discord sign-in. Officers create and edit raid or dungeon events, open one event for reservations, close it afterward, approve members, award reserved loot, and export a CSV. They can change an event's instance before loot is awarded; doing so clears that event's old item catalog and unawarded reservations after confirmation, while preserving the guild priority order. After an award, the instance is locked, but the title and date can still be edited. Guild priority is randomized once from the owner's My menu and persists across all raid and dungeon events. The database permits this action only when the signed-in Supabase account has a developer membership and a Discord identity with provider ID `110915760951459840`; officers cannot run it. The owner can also delete events that have no awarded loot, including test events with unawarded reservations; the persistent priority order is not affected. When an item drops, only members with an unfulfilled reservation for that item are eligible. The highest eligible member receives the award and moves to the end of the guild list in one database operation; everyone else keeps their relative order. A player who does not receive an award keeps their place. Newly approved members join the end. Members set their WoW character and class in My menu, reserve items by name for the open event, and can review closed event history. The database enforces the reserve limit, event status, one-open-event rule, and highest-eligible-winner rule.

The main loot page highlights the open event above the upcoming and past event list. Officers create events on the separate `/loot/new/` page; the selected event's edit, status, export, and owner-only delete controls stay on the main page.

To enable it on the existing Supabase project:

1. Apply the SQL files in `supabase/migrations/` in timestamp order.
2. Sign in with Discord at `/loot/`, copy the account ID shown on the access screen, and use the SQL editor to bootstrap the developer account:

   ```sql
   insert into public.loot_members (user_id, display_name, role)
   values ('YOUR_SUPABASE_ACCOUNT_UUID', 'Your Discord name', 'developer');
   ```

3. Deploy the site. The existing `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are also needed by the Netlify function at runtime. Everloot item lookup works without an API key. Optionally set `EVERLOOT_API_KEY` in Netlify to raise Everloot's limits; keep it server-side.

If Discord shows **Unknown Application**, update Authentication → Sign In / Providers → Discord in the hosted Supabase project with the current Discord application's Client ID and matching Client Secret. Add `https://kqzburihdwxizwtkbtmw.supabase.co/auth/v1/callback` to that Discord application's OAuth2 redirects. These hosted credentials are not set by `supabase/config.toml` or the PLX frontend.

Only the developer can add or remove available items. In Catalog maintenance, the developer can autocomplete an Everloot instance name for **Sync observed boss drops** without changing the event's saved name. The sync resolves that exact name through Everloot, reads public encounter records for its map ID, keeps single-creature bosses reported by at least three distinct installs whose NPC name also matches, joins their creature IDs to observed item-drop edges reported by at least three installs, and fetches item names and icons from Everloot's tooltip endpoint. The sync adds new items without removing old items or changing reservations. It refuses incomplete pagination or unavailable encounter and drop data; items without a usable name are skipped. Missing drops mean unknown, not absent. The developer can also search for a player-recorded item and assign its boss manually when needed. An Everloot item search hit alone does not confirm that boss-to-item relationship. Members see a link to the Everloot item record and the footer credits Everloot contributors. Officers never maintain items. Members never use item IDs. Creating another event for the same instance and event type copies its previous item list, including pictures. The app does not use ForeverDB or DungeonJournal data.

The instance field accepts any dungeon or raid name and suggests matching Everloot instance names alongside previously created names. The app will not present unverified boss drops as reservable loot. Blizzard's published [new dungeon overview](https://worldofwarcraft.blizzard.com/en-us/news/24301455/) covers new content only; it is not used as a complete Forever dungeon catalog.

For local item lookup testing, run through Netlify Dev so `/.netlify/functions/everloot-item` is available. The plain Vite dev server does not serve Netlify Functions. Add `http://localhost:8888/**` to the Supabase Auth redirect allowlist if your hosted project does not already allow it. For a credential-free UI sample, build with `node node_modules/vite/bin/vite.js build --mode preview --configLoader runner` and serve `dist` with `node scripts/local-preview.mjs`, then open `/loot/?demo=1`.

## PlxTogether

The installation guide is served at `/plxtogether/` with a link from the roster page. Addon source and tests live in `addons/PlxTogether`.

Pushing addon or packaging-workflow changes to `main` automatically runs the **PlxTogether friends package** workflow to test, build, and publish the single friends download. A `plxtogether-v0.5.0` tag push or manual workflow run also works. Runs are serialized to avoid simultaneous uploads. The package contains PlxTogether, the checksum-verified Questie 12.0.4 + QuestieDB 1.0.5 package, matching upstream source archives, notices, and a Windows installer. The download button links directly to the release asset and works without JavaScript or GitHub API access; an optional API request only adds the exact size. Netlify deploys the guide with the existing site build.

Build locally from a network-enabled PowerShell terminal with `./addons/PlxTogether/Build-Friends-Bundle.ps1`. Output goes to the ignored `addons/PlxTogether/dist` folder. Pass `-QuestieZip` to reuse an already downloaded official ZIP; its SHA256 is still checked. No large Questie archives are committed to Git.

Hero artwork: “Orgrimmar: Horde Territory” by Leonardo a.C., featured by Blizzard in its community fan-art spotlight.

A public, collaborative World of Warcraft guild preference board built with React, Supabase, and Netlify.

## Local setup

1. Create a Supabase project.
2. Run `supabase/schema.sql` in the Supabase SQL editor.
3. Copy `.env.example` to `.env`, add the project URL and publishable key from the Supabase Connect dialog, and set `VITE_SITE_PASSWORD`.
4. Run `npm install` and `npm run dev`.

The included RLS policies intentionally allow anyone with the site URL to read, add, and remove preferences. Never put a Supabase service-role key in the frontend.

## Netlify

Import this folder as a new site. Netlify reads `netlify.toml`. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` under Site configuration → Environment variables, then deploy.

The roster is public to view. The password unlocks add/remove controls for the current browser session. This gate runs entirely in the browser and is only a casual-access deterrent; it does not secure the Supabase API.

## Namecheap domain

In Netlify, open Domain management → Add a domain you already own. Netlify will show the exact DNS records. In Namecheap Advanced DNS, add those records (typically an ALIAS/A record for the apex and a CNAME for `www`). Enable Netlify-managed HTTPS after DNS resolves.
