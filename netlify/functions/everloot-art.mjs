import { createClient } from "@supabase/supabase-js";
import { everlootBossArt } from "./everloot-catalog.mjs";

const json = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(body) });

export async function handler(event) {
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
  const token = event.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return json(401, { error: "Sign in required" });
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !key) return json(503, { error: "Supabase is not configured" });
  const supabase = createClient(supabaseUrl, key, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: auth, error: authError } = await supabase.auth.getUser(token);
  if (authError || !auth.user) return json(401, { error: "Invalid session" });
  const { data: member } = await supabase.from("loot_members").select("role").eq("user_id", auth.user.id).maybeSingle();
  if (member?.role !== "developer") return json(403, { error: "Developer access required" });
  let ids;
  try { ids = JSON.parse(event.body || "{}").ids; } catch { return json(400, { error: "Invalid request" }); }
  if (!Array.isArray(ids) || ids.length > 500 || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) return json(400, { error: "Invalid NPC IDs" });
  try {
    const art = await everlootBossArt([...new Set(ids)]);
    return json(200, { images: [...art].filter(([, url]) => url).map(([npc_id, icon_url]) => ({ npc_id, icon_url })) });
  } catch (error) { return json(502, { error: error.message || "Everloot art unavailable" }); }
}
