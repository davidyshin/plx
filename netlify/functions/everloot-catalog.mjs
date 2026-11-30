import { createClient } from "@supabase/supabase-js";

const json = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(body) });
const cache = new Map();

async function get(path) {
  const saved = cache.get(path);
  if (saved && saved.expires > Date.now()) return saved.value;
  const headers = { Accept: "application/json" };
  if (process.env.EVERLOOT_API_KEY) headers.Authorization = `Bearer ${process.env.EVERLOOT_API_KEY}`;
  const response = await fetch(`https://everloot.app${path}`, { headers, signal: AbortSignal.timeout(12000) });
  if (response.status === 429) throw new Error("Everloot's request limit was reached. Add a free EVERLOOT_API_KEY or try later.");
  if (!response.ok) throw new Error(`Everloot returned ${response.status}`);
  const value = await response.json();
  cache.set(path, { value, expires: Date.now() + 10 * 60 * 1000 });
  return value;
}

async function pages(path, field, maxPages) {
  const rows = [];
  let offset = 0;
  const limit = process.env.EVERLOOT_API_KEY ? 5000 : 500;
  for (let page = 0; page < maxPages; page++) {
    const separator = path.includes("?") ? "&" : "?";
    const body = await get(`${path}${separator}offset=${offset}&limit=${limit}`);
    if (body.unreachable || !Array.isArray(body[field])) throw new Error("Everloot data is unavailable; no items were imported.");
    rows.push(...body[field]);
    if (!body.next) return { rows, dataAsOf: body.dataAsOf || null };
    if (!Number.isInteger(body.offset) || !Number.isInteger(body.limit) || body.limit <= 0 || body.offset + body.limit <= offset) throw new Error("Everloot pagination could not be verified.");
    offset = body.offset + body.limit;
  }
  throw new Error("Everloot has more data than this sync can safely read. Add an API key and retry later.");
}

export function confirmedBosses(records, instanceMapId) {
  const encounters = new Map();
  for (const row of records) {
    if (row.kind !== "encounter" || row.instanceMapId !== instanceMapId || !Number.isSafeInteger(row.encounterId) || row.encounterId <= 0 || typeof row.installId !== "string" || !row.installId || typeof row.name !== "string") continue;
    const group = encounters.get(row.encounterId) || [];
    group.push(row);
    encounters.set(row.encounterId, group);
  }
  const bosses = [];
  for (const [encounterId, rows] of encounters) {
    if (new Set(rows.map((row) => row.installId)).size < 3) continue;
    const names = new Map();
    const npcIds = new Map();
    for (const row of rows) {
      const name = row.name.trim();
      if (name.length >= 2 && name.length <= 100) {
        const key = name.toLocaleLowerCase("en-US");
        const named = names.get(key) || { name, installs: new Set() };
        named.installs.add(row.installId);
        names.set(key, named);
      }
      for (const npcId of Array.isArray(row.npcIds) ? row.npcIds : []) {
        if (!Number.isSafeInteger(npcId) || npcId <= 0) continue;
        const installs = npcIds.get(npcId) || new Set();
        installs.add(row.installId);
        npcIds.set(npcId, installs);
      }
    }
    const name = [...names.values()].filter((value) => value.installs.size >= 3).sort((a, b) => b.installs.size - a.installs.size)[0]?.name;
    const corroboratedIds = [...npcIds].filter(([, installs]) => installs.size >= 3).map(([id]) => id).sort((a, b) => a - b);
    if (name) bosses.push({ encounterId, npcId: corroboratedIds[0] ?? null, npcIds: corroboratedIds, name });
  }
  return bosses.sort((a, b) => a.encounterId - b.encounterId);
}

export function reportedDrops(rates, npcIds) {
  const known = new Set(npcIds);
  return rates.filter((rate) => known.has(rate.sourceNpcId) && Number.isSafeInteger(rate.itemId) && rate.itemId > 0 && Number(rate.reporters) >= 1 && Number(rate.drops) >= 1);
}

export function exactNpcId(name, hits, rates) {
  const normalized = name.trim().toLocaleLowerCase("en-US");
  const ids = new Set();
  for (const hit of hits) {
    if (hit.kind === "npc" && hit.name?.trim().toLocaleLowerCase("en-US") === normalized && hit.gameVersion === "forever" && Number.isSafeInteger(hit.gameId) && hit.gameId > 0) ids.add(hit.gameId);
  }
  for (const rate of rates) {
    if (rate.sourceName?.trim().toLocaleLowerCase("en-US") === normalized && Number.isSafeInteger(rate.sourceNpcId) && rate.sourceNpcId > 0) ids.add(rate.sourceNpcId);
  }
  return ids.size === 1 ? [...ids][0] : null;
}

export function renderUrlForNpc(manifest, assetBase, npcId) {
  if (manifest?.schema !== "everloot.game-renders/1") return null;
  const display = manifest.npcs?.[String(npcId)];
  const picture = manifest.creatureDisplays?.[String(display)];
  if (!Number.isSafeInteger(display) || !/^renders\/[0-9a-f]{32}\.webp$/.test(picture || "")) return null;
  const base = new URL(assetBase);
  return `${base.origin}/${picture}`;
}

async function bossRenders(npcIds, iconUrl) {
  if (!npcIds.length || typeof iconUrl !== "string") return new Map();
  let base;
  try {
    const icon = new URL(iconUrl);
    if (icon.hostname !== "assets.everloot.app" || !/\/icons\/[^/]+\.webp$/.test(icon.pathname)) return new Map();
    base = `${icon.origin}${icon.pathname.slice(0, icon.pathname.lastIndexOf("/icons/"))}`;
  } catch { return new Map(); }
  const key = `${base}/renders.json`;
  let manifest = cache.get(key)?.expires > Date.now() ? cache.get(key).value : null;
  if (!manifest) {
    try {
      const response = await fetch(key, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
      if (!response.ok) return new Map();
      manifest = await response.json();
      cache.set(key, { value: manifest, expires: Date.now() + 60 * 60 * 1000 });
    } catch { return new Map(); }
  }
  return new Map(npcIds.map((id) => [id, renderUrlForNpc(manifest, base, id)]));
}

export async function everlootBossArt(npcIds) {
  const item = await get("/api/tooltip/item/6948");
  return bossRenders(npcIds, item?.icon);
}

export function instanceMapIdFromHit(hit) {
  // Everloot catalog instances have no gameId. Their extId is a Map.db map id.
  if (hit?.kind !== "instance" || !/^[1-9]\d*$/.test(String(hit.extId ?? ""))) return null;
  const mapId = Number(hit.extId);
  return Number.isSafeInteger(mapId) ? mapId : null;
}

export async function handler(event) {
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed" });
  const name = event.queryStringParameters?.instance?.trim() || "";
  if (name.length < 2 || name.length > 100) return json(400, { error: "Choose an instance name" });
  const token = event.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return json(401, { error: "Sign in required" });
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const supabaseKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseKey) return json(503, { error: "Supabase is not configured" });
  const supabase = createClient(supabaseUrl, supabaseKey, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: auth, error: authError } = await supabase.auth.getUser(token);
  if (authError || !auth.user) return json(401, { error: "Invalid session" });
  const { data: member, error: memberError } = await supabase.from("loot_members").select("role").eq("user_id", auth.user.id).maybeSingle();
  if (memberError || member?.role !== "developer") return json(403, { error: "Developer access required" });

  try {
    const found = await get(`/api/tools/get_by_name?${new URLSearchParams({ name, kind: "instance" })}`);
    const matches = (Array.isArray(found.answer?.hits) ? found.answer.hits : []).filter((hit) => hit.kind === "instance" && hit.name?.toLocaleLowerCase("en-US") === name.toLocaleLowerCase("en-US"));
    if (matches.length !== 1) return json(404, { error: "Everloot could not identify one exact instance. Choose a suggested instance name." });
    const instanceMapId = instanceMapIdFromHit(matches[0]);
    if (instanceMapId === null) throw new Error("Everloot did not provide an instance map ID.");
    const encounters = await pages("/api/corpus/public?kinds=encounter", "records", 15);
    const encounterRows = encounters.rows.filter((row) => row.kind === "encounter" && row.instanceMapId === instanceMapId);
    const reportedBosses = confirmedBosses(encounters.rows, instanceMapId);
    if (reportedBosses.length > 25) throw new Error("Too many boss sources for one sync. Contact the developer to review this instance.");
    const bosses = reportedBosses;
    const diagnostics = { publicEncounterRows: encounterRows.length, corroboratedBosses: bosses.length, instanceMapId };
    if (!bosses.length) return json(200, { items: [], bosses: [], diagnostics, instanceMapId, dataAsOf: encounters.dataAsOf,
      message: encounterRows.length ? `${encounterRows.length} public encounter reports were found for this instance, but no boss name was corroborated by three installs yet.` : `No public encounter reports were found for instance map ${instanceMapId}. Everloot may still list bosses from game files, labelled unconfirmed.` });

    // ENCOUNTER_END on Forever often omits creature IDs. Match a unique exact NPC name
    // from Everloot's own NPC catalog or named drop sources when reports have no ID.
    const [drops, npcMatches] = await Promise.all([
      pages("/api/rollups/drops", "rates", 25),
      Promise.all(bosses.map(async (boss) => {
        if (boss.npcIds.length) return [];
        try {
          const found = await get(`/api/tools/get_by_name?${new URLSearchParams({ name: boss.name, kind: "npc" })}`);
          return Array.isArray(found.answer?.hits) ? found.answer.hits : [];
        } catch { return []; }
      })),
    ]);
    for (const [index, boss] of bosses.entries()) {
      if (boss.npcIds.length) continue;
      const id = exactNpcId(boss.name, npcMatches[index], drops.rows);
      if (id !== null) { boss.npcId = id; boss.npcIds = [id]; }
    }
    const npcIds = [...new Set(bosses.flatMap((boss) => boss.npcIds))];
    const candidates = bosses.flatMap((boss) => reportedDrops(drops.rows, boss.npcIds).map((rate) => ({ itemId: rate.itemId, bossName: boss.name, reporters: rate.reporters })));
    const uniqueItemIds = [...new Set(candidates.map((item) => item.itemId))];
    const tooltips = new Map();
    for (let start = 0; start < uniqueItemIds.length; start += 8) {
      const chunk = uniqueItemIds.slice(start, start + 8);
      await Promise.all(chunk.map(async (itemId) => {
        try {
          const body = await get(`/api/tooltip/item/${itemId}`);
          if (body.ok && body.id === itemId && typeof body.title === "string" && !/^Item \d+$/.test(body.title)) tooltips.set(itemId, body);
        } catch { /* Keep the rest of the confirmed catalog if one tooltip is missing. */ }
      }));
    }
    // Item icons point at Everloot's current asset build, whose renders.json maps NPCs to model art.
    // The NPC tooltip itself has no model image.
    let assetIcon = [...tooltips.values()].find((detail) => typeof detail.icon === "string")?.icon;
    if (!assetIcon && npcIds.length) {
      try { assetIcon = (await get("/api/tooltip/item/6948"))?.icon; } catch { /* Renders remain optional. */ }
    }
    const renders = await bossRenders(npcIds, assetIcon);
    const picturedBosses = bosses.map((boss) => ({ encounter_id: boss.encounterId, npc_id: boss.npcId, name: boss.name,
      icon_url: boss.npcIds.map((id) => renders.get(id)).find(Boolean) || null }));
    const items = candidates.flatMap(({ itemId, bossName }) => {
      const detail = tooltips.get(itemId);
      if (!detail) return [];
      return [{ name: detail.title.slice(0, 120), boss_name: bossName, wow_item_id: itemId, icon_url: typeof detail.icon === "string" && detail.icon.startsWith("https://") ? detail.icon : null, source: "everloot" }];
    });
    diagnostics.reportedDropRows = candidates.length;
    diagnostics.bossesWithNpc = bosses.filter((boss) => boss.npcIds.length).length;
    return json(200, { items, bosses: picturedBosses, diagnostics, instanceMapId, dataAsOf: drops.dataAsOf || encounters.dataAsOf,
      message: items.length ? null : npcIds.length ? "Everloot has not published named drop reports for these boss creatures yet." : "Everloot has boss encounters but has not tied their creatures to them yet; drops and model pictures are unavailable until that mapping is reported." });
  } catch (error) {
    return json(502, { error: error.message || "Everloot catalog lookup failed" });
  }
}
