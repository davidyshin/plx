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

export function confirmedDrops(edges, npcId) {
  return [...new Set(edges.filter((edge) => edge.fromKind === "item" && edge.toKind === "npc" && edge.toId === npcId && edge.rel === "dropped_by" && edge.evidence === "observed" && Number(edge.installs) >= 3 && Number.isSafeInteger(edge.fromId) && edge.fromId > 0).map((edge) => edge.fromId))];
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

    const picturedBosses = [];
    for (let start = 0; start < bosses.length; start += 8) {
      const chunk = await Promise.all(bosses.slice(start, start + 8).map(async (boss) => {
        if (boss.npcId === null) return { encounter_id: boss.encounterId, npc_id: null, name: boss.name, icon_url: null };
        try {
          const detail = await get(`/api/tooltip/npc/${boss.npcId}`);
          return { encounter_id: boss.encounterId, npc_id: boss.npcId, name: boss.name,
            icon_url: detail?.ok && detail.type === "npc" && detail.id === boss.npcId && typeof detail.icon === "string" && detail.icon.startsWith("https://") ? detail.icon : null };
        } catch { return { encounter_id: boss.encounterId, npc_id: boss.npcId, name: boss.name, icon_url: null }; }
      }));
      picturedBosses.push(...chunk);
    }

    const candidates = [];
    for (const boss of bosses) {
      for (const npcId of boss.npcIds) {
        const edges = await pages(`/api/edges?to_kind=npc&to_id=${npcId}&rel=dropped_by&evidence=observed`, "edges", 2);
        for (const itemId of confirmedDrops(edges.rows, npcId)) candidates.push({ itemId, bossName: boss.name });
      }
    }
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
    const items = candidates.flatMap(({ itemId, bossName }) => {
      const detail = tooltips.get(itemId);
      if (!detail) return [];
      return [{ name: detail.title.slice(0, 120), boss_name: bossName, wow_item_id: itemId, icon_url: typeof detail.icon === "string" && detail.icon.startsWith("https://") ? detail.icon : null, source: "everloot" }];
    });
    return json(200, { items, bosses: picturedBosses, diagnostics, instanceMapId, dataAsOf: encounters.dataAsOf, message: items.length ? null : `${bosses.length} bosses were confirmed from ${encounterRows.length} public reports, but no boss drops have three independent reports and an item name yet.` });
  } catch (error) {
    return json(502, { error: error.message || "Everloot catalog lookup failed" });
  }
}
