import { createClient } from "@supabase/supabase-js";

const json = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

const cache = new Map();

async function everloot(path) {
  const cached = cache.get(path);
  if (cached && cached.expires > Date.now()) return cached.body;
  const headers = { Accept: "application/json" };
  if (process.env.EVERLOOT_API_KEY) headers.Authorization = `Bearer ${process.env.EVERLOOT_API_KEY}`;
  const response = await fetch(`https://everloot.app${path}`, { headers, signal: AbortSignal.timeout(10000) });
  if (response.status === 429) throw new Error("Everloot rate limit reached. Try again later.");
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Everloot lookup failed (${response.status})`);
  const body = await response.json();
  cache.set(path, { body, expires: Date.now() + 10 * 60 * 1000 });
  return body;
}

export async function handler(event) {
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed" });
  const query = event.queryStringParameters?.q?.trim() || "";
  const id = event.queryStringParameters?.id || "";
  const kind = event.queryStringParameters?.kind === "instance" ? "instance" : "item";
  const searching = query.length > 0;
  if (searching ? query.length < 3 || query.length > 80 : !/^[1-9]\d{0,8}$/.test(id)) {
    return json(400, { error: searching ? "Search needs 3 to 80 characters" : "Enter a valid item ID" });
  }

  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const supabaseKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseKey) return json(503, { error: "Supabase is not configured" });
  const sessionToken = event.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  if (!sessionToken) return json(401, { error: "Sign in required" });
  const supabase = createClient(supabaseUrl, supabaseKey, {
    global: { headers: { Authorization: `Bearer ${sessionToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: auth, error: authError } = await supabase.auth.getUser(sessionToken);
  if (authError || !auth.user) return json(401, { error: "Invalid session" });
  const { data: member, error: memberError } = await supabase.from("loot_members").select("role").eq("user_id", auth.user.id).maybeSingle();
  if (memberError || !member || (kind === "item" && member.role !== "developer") || !["officer", "developer"].includes(member.role)) {
    return json(403, { error: kind === "item" ? "Developer access required" : "Officer access required" });
  }

  try {
    if (searching) {
      const params = new URLSearchParams({ query, kind, limit: "20" });
      const body = await everloot(`/api/tools/search_knowledge?${params}`);
      const results = (Array.isArray(body?.answer?.hits) ? body.answer.hits : [])
        .filter((hit) => hit.kind === kind && typeof hit.name === "string")
        .map((hit) => ({ id: Number(kind === "instance" ? hit.extId ?? hit.gameId : hit.gameId), name: hit.name }))
        .filter((hit) => Number.isSafeInteger(hit.id) && hit.id > 0)
        .filter((hit) => hit.name.toLowerCase().includes(query.toLowerCase()))
        .slice(0, 10);
      return json(200, { results });
    }
    if (kind === "instance") return json(400, { error: "Instance lookup needs a name" });
    const body = await everloot(`/api/tooltip/item/${id}`);
    if (!body?.ok || body.type !== "item" || body.id !== Number(id)) return json(404, { error: "Everloot has no confirmed item record yet" });
    const iconUrl = typeof body.icon === "string" && body.icon.startsWith("https://") ? body.icon : null;
    return json(200, { id: body.id, name: body.title, icon_url: iconUrl, source_url: body.url });
  } catch (error) {
    return json(502, { error: error.message || "Could not reach Everloot" });
  }
}
