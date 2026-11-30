# PLX guild loot

## Loot reservations

The loot app lives at `/loot/`. Discord OAuth signs people into the roster; no Discord server membership check runs. The five configured officer Discord IDs can manage events, awards, and the one-time starting priority. The developer account can also import Dungeon Journal data and add confirmed items manually.

The open event is highlighted above upcoming events and history. Officers create events at `/loot/new/`. A member chooses items from the open event and sets a character name and class in My menu. When a reserved item drops, the highest eligible reserver wins; recording the award moves that player to the bottom of the priority list across events.

Dungeon names, bosses, rare spawns, chest and trash drops, encounter order, item names, slot, and quality come from `ForeverDungeonJournal/Data/Dungeons.lua`. A developer imports the updated file in Catalog maintenance after updating the addon. The catalog is saved in Supabase and copied to active and future dungeon events. Item names and pictures link to Wowhead Forever, whose hover tooltips show full item stats when available. Raid names can be entered manually until raid data is imported.

To set up a new Supabase project, apply the SQL files in `supabase/migrations/` in timestamp order, configure the Discord OAuth provider, and deploy the site with `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. The Discord application must list the Supabase Auth callback as an OAuth2 redirect. For local Netlify Functions such as item icons, run Netlify Dev; the plain Vite server does not serve `/.netlify/functions/`.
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
