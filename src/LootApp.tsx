import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { ArrowDown, ArrowUp, CalendarDays, Check, Download, LoaderCircle, LockKeyhole, LogIn, LogOut, Package, Plus, Search, Shield, Shuffle, Trash2, UserRound, Users } from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { configured, supabase } from "./supabase";
import LootDemo from "./LootDemo";
import { parseDungeonJournal } from "./dungeonJournal";
import bossPortraits from "./bossPortraits.json";
import "./loot.css";

type Role = "member" | "officer" | "developer";
type Member = { user_id: string; display_name: string; role: Role };
type Profile = { user_id: string; character_name: string; class_name: string };
type RaidEvent = { id: string; title: string; instance_name: string; content_type: "raid" | "dungeon"; starts_at: string; reserve_limit: number; status: "upcoming" | "open" | "closed" };
type EventEdits = Pick<RaidEvent, "title" | "instance_name" | "content_type" | "starts_at" | "reserve_limit">;
type Item = { id: string; name: string; boss_name: string; wow_item_id: number | null; icon_url: string | null; source: "manual" | "blizzard" | "everloot" | "dungeonjournal" };
type CatalogItem = Pick<Item, "name" | "boss_name" | "wow_item_id" | "icon_url" | "source">;
type CatalogBoss = { encounter_id: number; npc_id: number | null; name: string; icon_url: string | null };
type EventBoss = CatalogBoss & { id: string; raid_id: string };
type Reservation = { id: string; item_id: string; user_id: string; character_name: string; created_at: string; fulfilled_at: string | null; awarded_by: string | null };
type Priority = { user_id: string; position: number };
type Suggestion = { id: number; name: string };
const itemIconCache = new Map<number, Promise<string | null>>();
function ItemArt({ item, small = false }: { item: Item; small?: boolean }) {
  const holder = useRef<HTMLDivElement>(null);
  const [icon, setIcon] = useState(item.icon_url);
  useEffect(() => {
    if (item.icon_url) { setIcon(item.icon_url); return; }
    if (!item.wow_item_id) return;
    let active = true;
    const load = () => {
      const id = item.wow_item_id!;
      let pending = itemIconCache.get(id);
      if (!pending) {
        pending = fetch(`https://everloot.app/api/tooltip/item/${id}`)
          .then((response) => response.ok ? response.json() : null)
          .then((body) => body?.ok && body.id === id && typeof body.icon === "string" && body.icon.startsWith("https://") ? body.icon as string : null)
          .catch(() => null);
        itemIconCache.set(id, pending);
      }
      void pending.then((url) => { if (active) setIcon(url); });
    };
    if (!holder.current || !window.IntersectionObserver) load();
    else {
      const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); load(); } }, { rootMargin: "200px" });
      observer.observe(holder.current);
      return () => { active = false; observer.disconnect(); };
    }
    return () => { active = false; };
  }, [item.icon_url, item.wow_item_id]);
  return <div ref={holder} className={small ? "loot-my-art" : "loot-item-art"}><Package size={small ? 18 : 23} aria-hidden="true" />{icon && <img src={icon} alt="" loading="lazy" onError={(event) => { event.currentTarget.style.display = "none"; }} />}</div>;
}
const instanceSearchCache = new Map<string, { results: Suggestion[]; expires: number }>();
function cachedEverlootInstances(query: string) {
  const cached = instanceSearchCache.get(query.trim().toLocaleLowerCase("en-US"));
  return cached && cached.expires > Date.now() ? cached.results : null;
}
async function searchEverlootInstances(query: string, signal: AbortSignal): Promise<Suggestion[]> {
  const key = query.trim().toLocaleLowerCase("en-US");
  const cached = cachedEverlootInstances(query);
  if (cached) return cached;
  if (!supabase) throw new Error("Supabase is not configured");
  const { data } = await supabase.auth.getSession();
  if (signal.aborted) return [];
  const response = await fetch(`/.netlify/functions/everloot-item?kind=instance&q=${encodeURIComponent(query.trim())}`, {
    headers: { Authorization: `Bearer ${data.session?.access_token || ""}` }, signal,
  });
  if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Use Netlify Dev for instance search");
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Everloot instance search failed");
  const results = Array.isArray(body.results) ? body.results as Suggestion[] : [];
  instanceSearchCache.set(key, { results, expires: Date.now() + 10 * 60 * 1000 });
  return results;
}
const classes = ["Druid", "Hunter", "Mage", "Paladin", "Priest", "Rogue", "Shaman", "Warlock", "Warrior"];
const discordName = (user: User) => String(user.user_metadata?.full_name || user.user_metadata?.name || user.user_metadata?.user_name || "Discord member").slice(0, 80);
const eventDate = (value: string) => new Date(value).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const localDateTime = (value: string) => {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

function ClassIcon({ name, large = false }: { name: string; large?: boolean }) {
  return <span className={`loot-class-icon${large ? " is-large" : ""}`} aria-hidden="true">
    <span>{name.charAt(0)}</span>
    <img src={`https://cdnassets.raider.io/images/classes/class_${name.toLowerCase()}.png`} alt="" loading="lazy" onError={(event) => { event.currentTarget.style.display = "none"; }} />
  </span>;
}

function EventEditor({ event, busy, hasAwards, onSave }: { event: RaidEvent; busy: boolean; hasAwards: boolean; onSave: (edits: EventEdits) => Promise<void> }) {
  const [title, setTitle] = useState(event.title);
  const [instance, setInstance] = useState(event.instance_name);
  const [contentType, setContentType] = useState(event.content_type);
  const [date, setDate] = useState(localDateTime(event.starts_at));
  const [limit, setLimit] = useState(event.reserve_limit);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [hint, setHint] = useState("");
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    setTitle(event.title);
    setInstance(event.instance_name);
    setContentType(event.content_type);
    setDate(localDateTime(event.starts_at));
    setLimit(event.reserve_limit);
  }, [event.title, event.instance_name, event.content_type, event.starts_at, event.reserve_limit]);

  useEffect(() => {
    if (!supabase || instance.trim().length < 3 || hasAwards) { setSuggestions([]); setHint(""); setSearching(false); return; }
    const cached = cachedEverlootInstances(instance);
    if (cached) { setSuggestions(cached); setHint(cached.length ? "Choose a suggested Everloot name." : "No Everloot match yet."); setSearching(false); return; }
    const controller = new AbortController();
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const results = await searchEverlootInstances(instance, controller.signal);
        if (!controller.signal.aborted) { setSuggestions(results); setHint(results.length ? "Choose a suggested Everloot name." : "No Everloot match yet."); }
      } catch { if (!controller.signal.aborted) { setSuggestions([]); setHint("Everloot suggestions unavailable."); } }
      finally { if (!controller.signal.aborted) setSearching(false); }
    }, 160);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [instance, hasAwards]);

  function submit(formEvent: FormEvent) {
    formEvent.preventDefault();
    if (!date) return;
    void onSave({ title: title.trim(), instance_name: instance.trim(), content_type: contentType, starts_at: new Date(date).toISOString(), reserve_limit: limit });
  }

  return <form onSubmit={submit}>
    <label>Title<input required minLength={3} maxLength={100} value={title} onChange={(value) => setTitle(value.target.value)} /></label>
    <label>Event type<select value={contentType} onChange={(value) => setContentType(value.target.value as RaidEvent["content_type"])} disabled={hasAwards}><option value="raid">Raid</option><option value="dungeon">Dungeon</option></select></label>
    <label>Instance<span className="loot-input-wrap"><input required minLength={2} maxLength={100} list={`loot-edit-instances-${event.id}`} value={instance} onChange={(value) => setInstance(value.target.value)} aria-describedby={`loot-edit-hint-${event.id}`} disabled={hasAwards} />{searching && <LoaderCircle className="loot-spinner loot-input-spinner" aria-hidden="true" />}</span></label>
    <datalist id={`loot-edit-instances-${event.id}`}>{[...new Set(suggestions.map((value) => value.name))].map((name) => <option key={name} value={name} />)}</datalist>
    <p id={`loot-edit-hint-${event.id}`} className="loot-field-hint" role="status">{hasAwards ? "The instance is locked because loot was awarded." : hint || "Changing the instance clears this event's items and unawarded reservations."}</p>
    <label>Date and time<input required type="datetime-local" value={date} onChange={(value) => setDate(value.target.value)} /></label>
    <label>Reserves per member<input required type="number" min={1} max={10} value={limit} onChange={(value) => setLimit(Number(value.target.value))} /></label>
    <button className="loot-primary" disabled={busy}>{busy ? <LoaderCircle className="loot-spinner" size={16} aria-hidden="true" /> : <Check size={15} />} Save event</button>
  </form>;
}

export default function LootApp() {
  if ((import.meta.env.DEV || import.meta.env.MODE === "preview") && new URLSearchParams(location.search).has("demo")) return <LootDemo />;
  return <LiveLootApp />;
}

function routePage(): "events" | "create" | "roster" {
  const path = location.pathname.replace(/\/+$/, "");
  return path === "/loot/new" ? "create" : path === "/loot/roster" ? "roster" : "events";
}

function LiveLootApp() {
  const [page, setPage] = useState<"events" | "create" | "roster">(routePage);
  const [rosterTab, setRosterTab] = useState<"members" | "priority">("members");
  const [user, setUser] = useState<User | null>(null);
  const [member, setMember] = useState<Member | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [guildCheck, setGuildCheck] = useState<"idle" | "checking" | "verified" | "denied">("idle");
  const checkedDiscordToken = useRef("");
  const [events, setEvents] = useState<RaidEvent[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [bosses, setBosses] = useState<EventBoss[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [priority, setPriority] = useState<Priority[]>([]);
  const [draftPriority, setDraftPriority] = useState<string[]>([]);
  const [priorityDraftDirty, setPriorityDraftDirty] = useState(false);
  const priorityDraftDirtyRef = useRef(false);
  const priorityDraftBaseline = useRef<string[]>([]);
  const [loadedEventId, setLoadedEventId] = useState("");
  const [eventLoading, setEventLoading] = useState(false);
  const eventRequest = useRef(0);
  const loadRequest = useRef(0);
  const itemSelectionRequest = useRef(0);
  const [priorityInitialized, setPriorityInitialized] = useState(false);
  const [owner, setOwner] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pendingItemId, setPendingItemId] = useState("");
  const [toast, setToast] = useState("");
  const [search, setSearch] = useState("");
  const [profileName, setProfileName] = useState("");
  const [profileClass, setProfileClass] = useState("");
  const [title, setTitle] = useState("");
  const [instance, setInstance] = useState("");
  const [instanceSuggestions, setInstanceSuggestions] = useState<Suggestion[]>([]);
  const [instanceHint, setInstanceHint] = useState("");
  const [instanceSearching, setInstanceSearching] = useState(false);
  const [syncInstance, setSyncInstance] = useState("");
  const [syncSuggestions, setSyncSuggestions] = useState<Suggestion[]>([]);
  const [syncHint, setSyncHint] = useState("");
  const [syncSearching, setSyncSearching] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [contentType, setContentType] = useState<"raid" | "dungeon">("raid");
  const [date, setDate] = useState("");
  const [limit, setLimit] = useState(2);
  const [itemName, setItemName] = useState("");
  const [itemBoss, setItemBoss] = useState("");
  const [itemId, setItemId] = useState("");
  const [verifiedId, setVerifiedId] = useState<number | null>(null);
  const [iconUrl, setIconUrl] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [searchHint, setSearchHint] = useState("");
  const [itemSearching, setItemSearching] = useState(false);
  const [catalogStatus, setCatalogStatus] = useState("");
  const [profileOpen, setProfileOpen] = useState(false);
  const profileDialog = useRef<HTMLElement>(null);
  const profileTrigger = useRef<HTMLButtonElement>(null);

  const officer = member?.role === "officer" || member?.role === "developer";
  const developer = member?.role === "developer";
  const profile = profiles.find((value) => value.user_id === user?.id);
  const active = events.find((value) => value.status === "open");
  const selected = events.find((value) => value.id === selectedId);
  const upcoming = events.filter((value) => value.status === "upcoming");
  const past = events.filter((value) => value.status === "closed");
  const mine = reservations.filter((value) => value.user_id === user?.id);
  const eventReady = Boolean(selected && loadedEventId === selected.id && !eventLoading);

  function navigate(pageName: "events" | "create" | "roster") {
    const path = pageName === "create" ? "/loot/new/" : pageName === "roster" ? "/loot/roster/" : "/loot/";
    if (location.pathname !== path) history.pushState(null, "", path);
    setPage(pageName);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  const load = useCallback(async (currentUser: User | null) => {
    const request = ++loadRequest.current;
    if (!supabase || !currentUser) { setMember(null); setOwner(false); setMembers([]); setProfiles([]); setPriority([]); setLoading(false); return; }
    const [self, roster, people, order, raids, prioritySetup, ownerCheck] = await Promise.all([
      supabase.from("loot_members").select("*").eq("user_id", currentUser.id).maybeSingle(),
      supabase.from("loot_members").select("*").order("display_name"),
      supabase.from("loot_profiles").select("*"),
      supabase.from("loot_priority").select("*").order("position"),
      supabase.from("loot_raids").select("*").order("starts_at", { ascending: false }),
      supabase.from("loot_priority_settings").select("initial_shuffle_at").eq("id", true).maybeSingle(),
      supabase.rpc("is_loot_owner"),
    ]);
    if (request !== loadRequest.current) return;
    const error = self.error || roster.error || people.error || order.error || raids.error || prioritySetup.error || ownerCheck.error;
    if (error) setToast(error.message);
    setMember(self.data as Member | null);
    setMembers((roster.data || []) as Member[]);
    const nextProfiles = (people.data || []) as Profile[];
    setProfiles(nextProfiles);
    const own = nextProfiles.find((value) => value.user_id === currentUser.id);
    setProfileName(own?.character_name || ""); setProfileClass(own?.class_name || "");
    const nextPriority = (order.data || []) as Priority[];
    setPriority(nextPriority);
    if (!priorityDraftDirtyRef.current) {
      const ids = nextPriority.map((entry) => entry.user_id);
      setDraftPriority(ids);
      priorityDraftBaseline.current = ids;
    }
    const nextEvents = (raids.data || []) as RaidEvent[];
    setEvents(nextEvents);
    setPriorityInitialized(Boolean(prioritySetup.data?.initial_shuffle_at));
    setOwner(Boolean(ownerCheck.data));
    setSelectedId((previous) => nextEvents.some((value) => value.id === previous) ? previous : nextEvents.find((value) => value.status === "open")?.id || nextEvents.find((value) => value.status === "upcoming")?.id || nextEvents[0]?.id || "");
    setLoading(false);
  }, []);
  const loadEvent = useCallback(async (id: string) => {
    const request = ++eventRequest.current;
    if (!supabase || !id) { setItems([]); setBosses([]); setReservations([]); setLoadedEventId(""); setEventLoading(false); return; }
    setEventLoading(true);
    const [loot, eventBosses, reserves] = await Promise.all([
      supabase.from("loot_items").select("*").eq("raid_id", id).order("boss_name").order("name"),
      supabase.from("loot_event_bosses").select("*").eq("raid_id", id).order("name"),
      supabase.from("loot_reservations").select("*").eq("raid_id", id).order("created_at"),
    ]);
    if (request !== eventRequest.current) return;
    const error = loot.error || eventBosses.error || reserves.error;
    if (error) setToast(error.message);
    setItems((loot.data || []) as Item[]);
    setBosses((eventBosses.data || []) as EventBoss[]);
    setReservations((reserves.data || []) as Reservation[]);
    setLoadedEventId(id);
    setEventLoading(false);
  }, []);

  useEffect(() => {
    if (!supabase) { setLoading(false); return; }
    const client = supabase;
    const verifyGuild = async (token: string) => {
      if (checkedDiscordToken.current === token) return;
      checkedDiscordToken.current = token;
      setGuildCheck("checking");
      const { error } = await client.functions.invoke("verify-guild-member", { body: { provider_token: token } });
      setGuildCheck(error ? "denied" : "verified");
      if (error) setToast(error.message);
      const { data } = await client.auth.getUser();
      if (data.user) await load(data.user);
    };
    client.auth.getUser().then(({ data }) => setUser(data.user));
    client.auth.getSession().then(({ data }) => { if (data.session?.provider_token) void verifyGuild(data.session.provider_token); });
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user || null);
      if (session?.provider_token) setTimeout(() => { void verifyGuild(session.provider_token!); }, 0);
      if (!session) { checkedDiscordToken.current = ""; setGuildCheck("idle"); }
    });
    return () => data.subscription.unsubscribe();
  }, [load]);
  useEffect(() => {
    const syncPage = () => setPage(routePage());
    window.addEventListener("popstate", syncPage);
    return () => window.removeEventListener("popstate", syncPage);
  }, []);
  useEffect(() => { void load(user); }, [user, load]);
  useEffect(() => { void loadEvent(selectedId); }, [selectedId, loadEvent]);
  useEffect(() => { setCatalogStatus(""); }, [selectedId]);
  useEffect(() => { setSyncInstance(selected?.instance_name || ""); setSyncSuggestions([]); setSyncHint(""); }, [selected?.id, selected?.instance_name]);
  useEffect(() => {
    if (!supabase || !user) return;
    const client = supabase;
    const channel = client.channel("loot-events-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "loot_raids" }, () => { void load(user); })
      .on("postgres_changes", { event: "*", schema: "public", table: "loot_items" }, () => { void loadEvent(selectedId); })
      .on("postgres_changes", { event: "*", schema: "public", table: "loot_reservations" }, () => { void loadEvent(selectedId); })
      .on("postgres_changes", { event: "*", schema: "public", table: "loot_priority" }, () => { void load(user); })
      .on("postgres_changes", { event: "*", schema: "public", table: "loot_priority_settings" }, () => { void load(user); })
      .on("postgres_changes", { event: "*", schema: "public", table: "loot_members" }, () => { void load(user); })
      .on("postgres_changes", { event: "*", schema: "public", table: "loot_profiles" }, () => { void load(user); }).subscribe();
    return () => { void client.removeChannel(channel); };
  }, [user, selectedId, load, loadEvent]);
  useEffect(() => { if (toast) { const timer = setTimeout(() => setToast(""), 4500); return () => clearTimeout(timer); } }, [toast]);
  useEffect(() => {
    if (!profileOpen) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setProfileOpen(false);
      if (event.key !== "Tab" || !profileDialog.current) return;
      const focusable = [...profileDialog.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href]')];
      if (!focusable.length) return;
      const first = focusable[0]; const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("keydown", close); (profileTrigger.current || previousFocus)?.focus(); };
  }, [profileOpen]);
  useEffect(() => {
    if (!supabase || !developer || verifiedId !== null || itemName.trim().length < 3) { setSuggestions([]); setSearchHint(""); setItemSearching(false); return; }
    const client = supabase;
    const controller = new AbortController();
    setItemSearching(true);
    const timer = setTimeout(async () => {
      try {
        const { data } = await client.auth.getSession();
        if (controller.signal.aborted) return;
        const response = await fetch(`/.netlify/functions/everloot-item?q=${encodeURIComponent(itemName.trim())}`, { headers: { Authorization: `Bearer ${data.session?.access_token || ""}` }, signal: controller.signal });
        if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Use Netlify Dev for Everloot search");
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Everloot search failed");
        if (!controller.signal.aborted) { setSuggestions(Array.isArray(body.results) ? body.results : []); setSearchHint(body.results?.length ? "" : "No Everloot match yet. You can add a verified item manually."); }
      } catch (error) { if (!controller.signal.aborted) setSearchHint((error as Error).message); }
      finally { if (!controller.signal.aborted) setItemSearching(false); }
    }, 220);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [developer, itemName, verifiedId]);
  useEffect(() => {
    if (!supabase || !officer || page !== "create" || instance.trim().length < 3) { setInstanceSuggestions([]); setInstanceHint(""); setInstanceSearching(false); return; }
    const cached = cachedEverlootInstances(instance);
    if (cached) { setInstanceSuggestions(cached); setInstanceHint(cached.length ? "Choose a suggested Everloot name to make later sync easier." : "No Everloot match yet. You can still create the event."); setInstanceSearching(false); return; }
    const controller = new AbortController();
    setInstanceSearching(true);
    const timer = setTimeout(async () => {
      try {
        const results = await searchEverlootInstances(instance, controller.signal);
        if (!controller.signal.aborted) { setInstanceSuggestions(results); setInstanceHint(results.length ? "Choose a suggested Everloot name to make later sync easier." : "No Everloot match yet. You can still create the event."); }
      } catch { if (!controller.signal.aborted) { setInstanceSuggestions([]); setInstanceHint("Everloot suggestions are unavailable. You can still create the event."); } }
      finally { if (!controller.signal.aborted) setInstanceSearching(false); }
    }, 160);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [officer, page, instance]);
  useEffect(() => {
    if (!supabase || !developer || !selected || syncInstance.trim().length < 3) { setSyncSuggestions([]); setSyncHint(""); setSyncSearching(false); return; }
    const cached = cachedEverlootInstances(syncInstance);
    if (cached) { setSyncSuggestions(cached); setSyncHint(cached.length ? "Choose an exact Everloot name from the suggestions." : "No Everloot instance match yet. Try another name."); setSyncSearching(false); return; }
    const controller = new AbortController();
    setSyncSearching(true);
    const timer = setTimeout(async () => {
      try {
        const results = await searchEverlootInstances(syncInstance, controller.signal);
        if (!controller.signal.aborted) { setSyncSuggestions(results); setSyncHint(results.length ? "Choose an exact Everloot name from the suggestions." : "No Everloot instance match yet. Try another name."); }
      } catch (error) { if (!controller.signal.aborted) { setSyncSuggestions([]); setSyncHint((error as Error).message); } }
      finally { if (!controller.signal.aborted) setSyncSearching(false); }
    }, 160);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [developer, selected?.id, syncInstance]);

  const groups = useMemo(() => {
    const result = new Map<string, Item[]>();
    const term = search.trim().toLocaleLowerCase("en-US");
    const matched = items.filter((item) => `${item.name} ${item.boss_name}`.toLocaleLowerCase("en-US").includes(term));
    bosses.forEach((boss) => {
      const group = matched.filter((item) => item.boss_name.toLocaleLowerCase("en-US") === boss.name.toLocaleLowerCase("en-US"));
      if (!term || boss.name.toLocaleLowerCase("en-US").includes(term) || group.length) result.set(boss.name, group);
    });
    matched.forEach((item) => {
      const boss = item.boss_name || "Other drops";
      if (!bosses.some((entry) => entry.name.toLocaleLowerCase("en-US") === boss.toLocaleLowerCase("en-US"))) result.set(boss, [...(result.get(boss) || []), item]);
    });
    return [...result.entries()];
  }, [items, bosses, search]);

  async function signIn() {
    if (!supabase) return;
    const { error } = await supabase.auth.signInWithOAuth({ provider: "discord", options: { redirectTo: `${location.origin}/loot/`, scopes: "guilds" } });
    if (error) setToast(error.message);
  }
  function movePriority(index: number, direction: -1 | 1) {
    if (!owner || index + direction < 0 || index + direction >= draftPriority.length) return;
    if (!priorityDraftDirtyRef.current) priorityDraftBaseline.current = priority.map((entry) => entry.user_id);
    priorityDraftDirtyRef.current = true;
    setPriorityDraftDirty(true);
    setDraftPriority((current) => {
      const next = [...current];
      [next[index], next[index + direction]] = [next[index + direction], next[index]];
      return next;
    });
  }
  async function savePriority() {
    if (!supabase || !owner || !user || busy || !priorityInitialized) return;
    if (!confirm("Save this guild priority order? This changes who wins the next eligible drop.")) return;
    setBusy(true);
    const { error } = await supabase.rpc("set_loot_priority_order_checked", { ordered_user_ids: draftPriority, expected_user_ids: priorityDraftBaseline.current });
    setBusy(false);
    setToast(error?.message || "Guild priority order saved");
    if (!error) { priorityDraftDirtyRef.current = false; setPriorityDraftDirty(false); await load(user); }
  }
  function resetPriorityDraft() {
    const ids = priority.map((entry) => entry.user_id);
    priorityDraftDirtyRef.current = false;
    priorityDraftBaseline.current = ids;
    setDraftPriority(ids);
    setPriorityDraftDirty(false);
  }
  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !user || !member) return;
    const { error } = await supabase.from("loot_profiles").upsert({ user_id: user.id, character_name: profileName.trim(), class_name: profileClass, updated_at: new Date().toISOString() });
    setToast(error?.message || "Profile saved");
    if (!error) { await load(user); setProfileOpen(false); }
  }
  async function createEvent(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !user || !officer || !date) return;
    setBusy(true);
    const { data, error } = await supabase.from("loot_raids").insert({ title: title.trim(), instance_name: instance.trim(), content_type: contentType, starts_at: new Date(date).toISOString(), reserve_limit: limit, status: "upcoming", created_by: user.id }).select("id").single();
    setBusy(false);
    if (error) { setToast(error.message); return; }
    setTitle(""); setInstance(""); setDate("");
    await load(user); if (data) setSelectedId(data.id);
    navigate("events");
    setToast("Event created. Open it when reservations should begin.");
  }
  async function changeStatus(event: RaidEvent, status: "open" | "closed") {
    if (!supabase || !user || !officer) return;
    if (!confirm(status === "open" ? `Open reservations for ${event.title}?` : `Close reservations for ${event.title}?`)) return;
    if (status === "open" && active && active.id !== event.id) { setToast("Close the current event first"); return; }
    const { error } = await supabase.from("loot_raids").update({ status }).eq("id", event.id);
    setToast(error?.message || (status === "open" ? "Reservations are open" : "Event closed"));
    if (!error) { await load(user); setSelectedId(event.id); }
  }
  async function editEvent(event: RaidEvent, edits: EventEdits) {
    if (!supabase || !user || !officer || busy) return;
    const changingInstance = event.instance_name.toLocaleLowerCase("en-US") !== edits.instance_name.toLocaleLowerCase("en-US") || event.content_type !== edits.content_type;
    setBusy(true);
    try {
      if (changingInstance) {
        const [itemCount, reserveCount, awardCount] = await Promise.all([
          supabase.from("loot_items").select("id", { count: "exact", head: true }).eq("raid_id", event.id),
          supabase.from("loot_reservations").select("id", { count: "exact", head: true }).eq("raid_id", event.id),
          supabase.from("loot_reservations").select("id", { count: "exact", head: true }).eq("raid_id", event.id).not("fulfilled_at", "is", null),
        ]);
        const error = itemCount.error || reserveCount.error || awardCount.error;
        if (error) throw error;
        if (awardCount.count) { setToast("The instance cannot change after loot has been awarded."); return; }
        if ((itemCount.count || reserveCount.count) && !confirm(`Change ${event.title} to ${edits.instance_name}? This removes ${itemCount.count || 0} old items and ${reserveCount.count || 0} unawarded reservations. Guild priority stays unchanged.`)) return;
      }
      const { error } = await supabase.rpc("edit_loot_event", {
        target_event_id: event.id,
        new_title: edits.title,
        new_instance_name: edits.instance_name,
        new_content_type: edits.content_type,
        new_starts_at: edits.starts_at,
        new_reserve_limit: edits.reserve_limit,
      });
      if (error) throw error;
      setToast(changingInstance ? "Event updated. Sync loot for its new instance." : "Event updated");
      await load(user);
      await loadEvent(event.id);
    } catch (error) { setToast((error as Error).message); }
    finally { setBusy(false); }
  }
  async function deleteEvent(event: RaidEvent) {
    if (!supabase || !user || !owner || busy) return;
    setBusy(true);
    try {
      const [itemCount, reserveCount, awardCount] = await Promise.all([
        supabase.from("loot_items").select("id", { count: "exact", head: true }).eq("raid_id", event.id),
        supabase.from("loot_reservations").select("id", { count: "exact", head: true }).eq("raid_id", event.id),
        supabase.from("loot_reservations").select("id", { count: "exact", head: true }).eq("raid_id", event.id).not("fulfilled_at", "is", null),
      ]);
      const error = itemCount.error || reserveCount.error || awardCount.error;
      if (error) throw error;
      if (awardCount.count) { setToast("Events with awarded loot stay in history and cannot be deleted."); return; }
      const message = `Permanently delete ${event.title} (${event.instance_name})? This removes ${itemCount.count || 0} items and ${reserveCount.count || 0} reservations. The guild priority order stays unchanged.`;
      if (!confirm(message)) return;
      const result = await supabase.rpc("delete_loot_event", { target_event_id: event.id });
      if (result.error) throw result.error;
      setToast(`${event.title} deleted`);
      setSelectedId("");
      await load(user);
    } catch (error) { setToast((error as Error).message); }
    finally { setBusy(false); }
  }
  async function reserve(item: Item) {
    if (!supabase || !user || !selected || selected.status !== "open") return;
    if (!profile) { setToast("Set your character and class in profile settings first"); setProfileOpen(true); return; }
    setBusy(true);
    setPendingItemId(item.id);
    const { error } = await supabase.from("loot_reservations").insert({ raid_id: selected.id, item_id: item.id, user_id: user.id, character_name: profile.character_name });
    setBusy(false); setPendingItemId("");
    setToast(error?.message || `${item.name} reserved for ${profile.character_name}`);
    if (!error) { await loadEvent(selected.id); if (user) await load(user); }
  }
  async function cancelReserve(id: string) {
    if (!supabase || !selected || selected.status !== "open" || busy) return;
    setBusy(true);
    setPendingItemId(reservations.find((entry) => entry.id === id)?.item_id || "");
    const { error } = await supabase.from("loot_reservations").delete().eq("id", id);
    setBusy(false); setPendingItemId("");
    setToast(error?.message || "Reservation removed");
    if (!error) await loadEvent(selected.id);
  }
  async function shuffle() {
    if (!supabase || !owner || priorityInitialized) return;
    if (!confirm("Set the guild's starting priority order by randomizing it once? This cannot be repeated.")) return;
    setBusy(true);
    const { error } = await supabase.rpc("initialize_loot_priority");
    setBusy(false);
    setToast(error?.message || "Guild priority order initialized");
    if (!error) { priorityDraftDirtyRef.current = false; setPriorityDraftDirty(false); if (selected) await loadEvent(selected.id); if (user) await load(user); }
  }
  async function award(reservation: Reservation, item: Item) {
    if (!supabase || !officer || !selected || selected.status !== "open" || reservation.fulfilled_at) return;
    if (!confirm(`Award ${item.name} to ${reservation.character_name}, the highest eligible reserver? They will move to the end of the guild priority list.`)) return;
    setBusy(true);
    const { error } = await supabase.rpc("award_reserved_loot", { reserve_id: reservation.id });
    setBusy(false);
    setToast(error?.message || `${item.name} awarded to ${reservation.character_name}. Priority updated.`);
    if (!error) { await loadEvent(selected.id); if (user) await load(user); }
  }
  async function lookupId() {
    if (!supabase || !developer) return;
    const id = Number(itemId);
    if (!Number.isInteger(id) || id <= 0) { setToast("Enter a valid item ID"); return; }
    const request = ++itemSelectionRequest.current;
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      const response = await fetch(`/.netlify/functions/everloot-item?id=${id}`, { headers: { Authorization: `Bearer ${data.session?.access_token || ""}` } });
      if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Use Netlify Dev for item lookup");
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Everloot item lookup failed");
      if (!body.name || body.id !== id) throw new Error("Everloot returned an invalid item");
      if (request !== itemSelectionRequest.current) return;
      setItemName(body.name); setVerifiedId(id); setIconUrl(body.icon_url || null); setSuggestions([]); setSearchHint(""); setToast(`${body.name} found`);
    } catch (error) { setToast((error as Error).message); }
    finally { setBusy(false); }
  }
  async function selectSuggestion(suggestion: Suggestion) {
    const request = ++itemSelectionRequest.current;
    setItemName(suggestion.name); setItemId(String(suggestion.id)); setVerifiedId(suggestion.id);
    setIconUrl(null); setSuggestions([]); setSearchHint("");
    if (!supabase) return;
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      const response = await fetch(`/.netlify/functions/everloot-item?id=${suggestion.id}`, { headers: { Authorization: `Bearer ${data.session?.access_token || ""}` } });
      if (!response.ok) return;
      const body = await response.json();
      if (request === itemSelectionRequest.current && body.id === suggestion.id) setIconUrl(body.icon_url || null);
    } catch { /* The item can still be selected when media lookup fails. */ }
    finally { setBusy(false); }
  }
  async function addItem(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !developer || !selected || selected.status === "closed") return;
    const id = itemId.trim() ? Number(itemId) : null;
    if (id !== null && (!Number.isInteger(id) || id <= 0)) { setToast("Item ID must be positive"); return; }
    const { error } = await supabase.from("loot_items").insert({ raid_id: selected.id, name: itemName.trim(), boss_name: itemBoss.trim(), wow_item_id: id, icon_url: id !== null && id === verifiedId ? iconUrl : null, source: id !== null && id === verifiedId ? "everloot" : "manual" });
    setToast(error?.message || `${itemName.trim()} added`);
    if (!error) { setItemName(""); setItemBoss(""); setItemId(""); setVerifiedId(null); setIconUrl(null); await loadEvent(selected.id); }
  }
  async function syncCatalog() {
    if (!supabase || !developer || !selected || selected.status === "closed" || busy) return;
    if (syncInstance.trim().length < 2) { setToast("Enter an Everloot instance name"); return; }
    if (syncInstance.trim().toLocaleLowerCase("en-US") !== selected.instance_name.toLocaleLowerCase("en-US") && !confirm(`Import Everloot drops for ${syncInstance.trim()} into ${selected.title} (${selected.instance_name})?`)) return;
    setBusy(true);
    setSyncing(true);
    setCatalogStatus("Checking Everloot's recorded boss drops…");
    try {
      const { data } = await supabase.auth.getSession();
      const response = await fetch(`/.netlify/functions/everloot-catalog?instance=${encodeURIComponent(syncInstance.trim())}`, { headers: { Authorization: `Bearer ${data.session?.access_token || ""}` } });
      if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Use Netlify Dev for catalog sync");
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Everloot catalog lookup failed");
      const incoming = (Array.isArray(body.items) ? body.items : []) as CatalogItem[];
      const incomingBosses = (Array.isArray(body.bosses) ? body.bosses : []) as CatalogBoss[];
      if (!incoming.length && !incomingBosses.length) { setCatalogStatus(body.message || "No confirmed bosses or drops found yet. Missing means unknown."); return; }
      const { data: added, error } = await supabase.rpc("sync_everloot_catalog_with_bosses", {
        target_event_id: selected.id,
        source_instance_name: syncInstance.trim(),
        entries: incoming,
        bosses: incomingBosses,
        reported_at: body.dataAsOf || null,
      });
      if (error) throw error;
      const count = added as { items: number; bosses: number } | null;
      const message = `${incomingBosses.length} bosses and ${count?.items || 0} new reported drops saved. They will appear in future ${selected.content_type} events. Everloot data as of ${body.dataAsOf ? new Date(body.dataAsOf).toLocaleString() : "unknown"}; missing drops remain unknown.`;
      setCatalogStatus(message);
      setToast(`${incomingBosses.length} bosses and ${count?.items || 0} new drops saved`);
      await loadEvent(selected.id);
    } catch (error) { setCatalogStatus((error as Error).message); setToast((error as Error).message); }
    finally { setBusy(false); setSyncing(false); }
  }
  async function importDungeonJournal(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !supabase || !developer || busy) return;
    setBusy(true);
    setCatalogStatus("Reading Dungeon Journal…");
    try {
      if (file.name !== "Dungeons.lua" || file.size > 4_000_000) throw new Error("Choose ForeverDungeonJournal/Data/Dungeons.lua");
      const parsed = parseDungeonJournal(await file.text());
      const totalItems = parsed.reduce((sum, instance) => sum + instance.bosses.reduce((count, boss) => count + boss.items.length, 0), 0);
      if (!confirm(`Import ${parsed.length} dungeons and ${totalItems} item entries from Dungeon Journal? This updates the shared guild catalog and active dungeon events.`)) return;
      setCatalogStatus(`Saving ${parsed.length} dungeons to the guild catalog…`);
      const { data, error } = await supabase.rpc("import_dungeon_journal", { payload: parsed });
      if (error) throw error;
      const result = data as { instances: number; bosses: number; items: number };
      let pictures = 0;
      try {
        setCatalogStatus("Fetching boss pictures…");
        const ids = [...new Set(parsed.flatMap((instance) => instance.bosses.map((boss) => boss.npc_id).filter((id): id is number => id !== null)))];
        const { data: session } = await supabase.auth.getSession();
        const response = await fetch("/.netlify/functions/everloot-art", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.session?.access_token || ""}` }, body: JSON.stringify({ ids }) });
        if (response.ok) {
          const art = await response.json() as { images: { npc_id: number; icon_url: string }[] };
          if (art.images.length) {
            const saved = await supabase.rpc("update_dungeon_journal_boss_art", { images: art.images });
            if (!saved.error) pictures = art.images.length;
          }
        }
      } catch { /* The catalog remains usable when the optional art service is unavailable. */ }
      const message = `Dungeon Journal imported: ${result.instances} dungeons, ${result.bosses} bosses, ${result.items} item entries${pictures ? `, ${pictures} boss pictures` : ""}. Active events and future events use this catalog.`;
      setCatalogStatus(message);
      setToast(message);
      if (selected) await loadEvent(selected.id);
    } catch (error) { setCatalogStatus((error as Error).message); setToast((error as Error).message); }
    finally { setBusy(false); }
  }
  async function removeItem(item: Item) {
    if (!supabase || !developer || !selected || selected.status === "closed") return;
    if (reservations.some((entry) => entry.item_id === item.id)) { setToast("Cancel existing reservations first"); return; }
    if (!confirm(`Remove ${item.name} from ${selected.title}?`)) return;
    const { error } = await supabase.from("loot_items").delete().eq("id", item.id);
    setToast(error?.message || `${item.name} removed`);
    if (!error) await loadEvent(selected.id);
  }
  function exportCsv() {
    if (!selected) return;
    const cell = (value: string) => `"${(`${/^[=+@\-\t\r]/.test(value) ? "'" : ""}${value}`).replace(/"/g, '""')}"`;
    const rows = [["Priority", "Character", "Class", "Discord", "Item", "Boss", "Reserved at", "Awarded at"]];
    for (const entry of reservations) {
      const item = items.find((value) => value.id === entry.item_id);
      const account = members.find((value) => value.user_id === entry.user_id);
      const character = profiles.find((value) => value.user_id === entry.user_id);
      rows.push([String((priority.findIndex((value) => value.user_id === entry.user_id) + 1) || ""), entry.character_name, character?.class_name || "", account?.display_name || "", item?.name || "", item?.boss_name || "", entry.created_at, entry.fulfilled_at || ""]);
    }
    const url = URL.createObjectURL(new Blob(["\uFEFF", rows.map((row) => row.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `${selected.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "event"}-reserves.csv`; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000); setToast("CSV downloaded");
  }

  return <div className="loot-app">
    <header className="loot-header"><a className="loot-brand" href="/loot/"><img src="/paddington-bear-logo.png" alt="" /><span>plx <small>guild loot</small></span></a><nav aria-label="Main navigation"><a className={page === "events" ? "active" : ""} aria-current={page === "events" ? "page" : undefined} href="/loot/" onClick={(event) => { event.preventDefault(); navigate("events"); }}>loot events</a><a className={page === "roster" ? "active" : ""} aria-current={page === "roster" ? "page" : undefined} href="/loot/roster/" onClick={(event) => { event.preventDefault(); navigate("roster"); }}>guild roster</a>{officer && <a className={page === "create" ? "active" : ""} aria-current={page === "create" ? "page" : undefined} href="/loot/new/" onClick={(event) => { event.preventDefault(); navigate("create"); }}>create event</a>}</nav>{user && member && <button ref={profileTrigger} className="loot-subtle loot-profile-button" onClick={() => setProfileOpen(true)}>{profile?.class_name ? <ClassIcon name={profile.class_name} /> : <UserRound size={16} />} My menu · {profile?.character_name || "Set character"}</button>}{user ? <button className="loot-subtle" onClick={() => supabase?.auth.signOut()}><LogOut size={16} /> Sign out</button> : <button className="loot-subtle" onClick={signIn}><LogIn size={16} /> Sign in</button>}</header>
    {toast && <div className="loot-toast" role="status"><Check size={18} /><span>{toast}</span><button onClick={() => setToast("")} aria-label="Dismiss notification">×</button></div>}
    <main className="loot-main">
      {!configured && <div className="loot-card">Supabase is not configured. Add site environment variables for the live app.</div>}
      {loading || guildCheck === "checking" ? <div className="loot-card loot-loading" role="status"><LoaderCircle className="loot-spinner" size={22} aria-hidden="true" /> {guildCheck === "checking" ? "Checking Discord server membership…" : "Loading guild loot…"}</div> : !user ? <div className="loot-gate"><Shield size={32} /><h1>Your guild's loot nights</h1><p>Sign in with Discord to see the open event and make your reservations.</p><button className="loot-primary" onClick={signIn}><LogIn size={17} /> Sign in with Discord</button></div> : !member ? <div className="loot-gate"><Users size={32} /><h1>Guild access</h1><p>{guildCheck === "denied" ? "Only members of the PLX Discord server can use guild loot." : `Signed in as ${discordName(user)}. Sign in again and allow Discord server access to join the roster.`}</p><button className="loot-primary" onClick={signIn}>Verify Discord server membership</button></div> : page === "roster" ? <section className="loot-roster-page">
        <div className="loot-create-heading"><span className="loot-eyebrow"><Users size={16} /> PLX DISCORD</span><h1>Guild roster</h1><p>Everyone here signed in through the guild Discord. Priority carries across raid and dungeon events.</p></div>
        <div className="loot-roster-tabs" role="group" aria-label="Guild roster views"><button type="button" aria-pressed={rosterTab === "members"} className={rosterTab === "members" ? "active" : ""} onClick={() => setRosterTab("members")}>Members</button><button type="button" aria-pressed={rosterTab === "priority"} className={rosterTab === "priority" ? "active" : ""} onClick={() => setRosterTab("priority")}>Loot Priority Tracker</button></div>
        {rosterTab === "members" ? <div className="loot-card"><div className="loot-section-title"><h2>Discord members</h2><span>{members.length} signed up</span></div><div className="loot-roster-list">{members.map((account) => { const character = profiles.find((value) => value.user_id === account.user_id); return <div className="loot-roster-person" key={account.user_id}>{character?.class_name ? <ClassIcon name={character.class_name} /> : <UserRound size={24} aria-hidden="true" />}<div><strong>{character?.character_name || account.display_name}</strong><small>{account.display_name} · {character?.class_name || "Character not set"}</small></div>{account.role !== "member" && <span className="loot-role-badge">{account.role}</span>}</div>; })}</div></div> : <div className="loot-card"><div className="loot-section-title"><h2><Shuffle size={19} /> Loot Priority Tracker</h2><span>{priority.length} people</span></div><p>The highest person who reserved a dropped item wins. An award moves that person to the bottom; everyone else keeps their place across events.</p>{owner && <p className="loot-field-hint">Only your Discord account can change this order manually.</p>}{(owner ? draftPriority : priority.map((entry) => entry.user_id)).map((id, index) => { const account = members.find((value) => value.user_id === id); const character = profiles.find((value) => value.user_id === id); return <div className="loot-priority-row" key={id}><strong>{index + 1}</strong>{character?.class_name && <ClassIcon name={character.class_name} />}<div><b>{character?.character_name || account?.display_name || "Guild member"}</b><small>{character?.class_name || "Class not set"} · {account?.display_name || "Discord"}</small></div>{owner && <div className="loot-priority-actions"><button type="button" className="loot-icon-button" disabled={busy || index === 0} onClick={() => movePriority(index, -1)} aria-label={`Move ${character?.character_name || account?.display_name || "member"} up`}><ArrowUp size={16} /></button><button type="button" className="loot-icon-button" disabled={busy || index === draftPriority.length - 1} onClick={() => movePriority(index, 1)} aria-label={`Move ${character?.character_name || account?.display_name || "member"} down`}><ArrowDown size={16} /></button></div>}</div>; })}{!priority.length && <div className="loot-empty">The list fills as guild members sign in.</div>}{owner && <div className="loot-priority-controls">{!priorityInitialized && <button className="loot-subtle" disabled={busy || priority.length < 2} onClick={shuffle}><Shuffle size={15} /> Randomize starting order once</button>}{priorityDraftDirty && <button className="loot-subtle" type="button" disabled={busy} onClick={resetPriorityDraft}>Reset changes</button>}<button className="loot-primary" disabled={busy || !priorityInitialized || !priorityDraftDirty || draftPriority.join() === priority.map((entry) => entry.user_id).join()} onClick={savePriority}><Check size={15} /> Save order</button></div>}</div>}
      </section> : officer && page === "create" ? <section className="loot-create-page">
        <button className="loot-subtle" type="button" onClick={() => navigate("events")}>Back to loot events</button>
        <div className="loot-create-heading"><span className="loot-eyebrow"><CalendarDays size={16} /> NEW GUILD EVENT</span><h1>Create a raid or dungeon</h1><p>Set the event details here. Reservations stay closed until you open them from the loot events page.</p></div>
        <div className="loot-card loot-create-card"><form onSubmit={createEvent}>
          <label>Event type<select value={contentType} onChange={(event) => setContentType(event.target.value as "raid" | "dungeon")}><option value="raid">Raid</option><option value="dungeon">Dungeon</option></select></label>
          <label>Title<input required minLength={3} maxLength={100} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Friday raid" /></label>
          <label>{contentType === "raid" ? "Raid" : "Dungeon"} instance<span className="loot-input-wrap"><input required minLength={2} maxLength={100} list="loot-instances" value={instance} onChange={(event) => setInstance(event.target.value)} aria-describedby="loot-instance-hint" placeholder="Search Everloot instances" />{instanceSearching && <LoaderCircle className="loot-spinner loot-input-spinner" aria-hidden="true" />}</span></label>
          <datalist id="loot-instances">{[...new Set([...instanceSuggestions.map((value) => value.name), ...events.filter((value) => value.content_type === contentType).map((value) => value.instance_name)])].map((name) => <option key={name} value={name} />)}</datalist>
          <p id="loot-instance-hint" className="loot-field-hint" role="status">{instanceHint || "Start typing to find an Everloot instance, or enter a name yourself."}</p>
          <div className="loot-create-fields"><label>Date and time<input required type="datetime-local" value={date} onChange={(event) => setDate(event.target.value)} /></label><label>Reserves per member<input required type="number" min={1} max={10} value={limit} onChange={(event) => setLimit(Number(event.target.value))} /></label></div>
          <div className="loot-create-actions"><button className="loot-primary" disabled={busy}>{busy ? <LoaderCircle className="loot-spinner" size={16} aria-hidden="true" /> : <Plus size={16} />} Create event</button><button className="loot-subtle" type="button" onClick={() => navigate("events")}>Cancel</button></div>
        </form></div>
      </section> : <>
        <div className="loot-topline"><span>PLX LOOT RESERVATIONS</span><span><span className="loot-online-dot" /> {member.display_name} · {member.role}</span></div>
        <section className={`loot-event-hero ${active ? "is-open" : ""}`}><div><span className="loot-eyebrow"><CalendarDays size={15} /> {active ? "ACTIVE EVENT · RESERVATIONS OPEN" : "NO ACTIVE EVENT"}</span><h1>{active?.title || "No raid is open right now"}</h1><p>{active ? `${active.content_type} · ${active.instance_name} · ${eventDate(active.starts_at)}` : upcoming.length ? `Next: ${upcoming[upcoming.length - 1].title}` : "An officer will schedule the next raid or dungeon."}</p><span className="loot-hero-note">{active ? `${active.reserve_limit} reservations per character · reserve from this event's loot` : "Past events and upcoming dates are listed below."}</span>{active && <button className="loot-primary loot-hero-action" onClick={() => { setSelectedId(active.id); document.getElementById("loot-event-details")?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>View active reservations</button>}</div>{active && <div className="loot-hero-side"><strong>{active.reserve_limit}</strong><span>reserves each</span></div>}</section>
        <section className="loot-event-list" aria-labelledby="loot-event-list-title">
          <div className="loot-event-list-heading"><div><span className="loot-eyebrow">GUILD SCHEDULE</span><h2 id="loot-event-list-title">Raid & dungeon events</h2></div>{officer && <button className="loot-primary" onClick={() => navigate("create")}><Plus size={16} /> Create event</button>}</div>
          {upcoming.length > 0 && <div className="loot-event-list-group"><h3>Upcoming</h3><div className="loot-event-list-grid">{[...upcoming].reverse().map((event) => <button key={event.id} className={`loot-event-tile${selectedId === event.id ? " is-selected" : ""}`} aria-pressed={selectedId === event.id} onClick={() => setSelectedId(event.id)}><span className="loot-event-tile-status">Upcoming {event.content_type}</span><strong>{event.title}</strong><span>{event.instance_name}</span><small>{eventDate(event.starts_at)}</small></button>)}</div></div>}
          {past.length > 0 && <div className="loot-event-list-group"><h3>History</h3><div className="loot-event-list-grid">{past.map((event) => <button key={event.id} className={`loot-event-tile${selectedId === event.id ? " is-selected" : ""}`} aria-pressed={selectedId === event.id} onClick={() => setSelectedId(event.id)}><span className="loot-event-tile-status">Past {event.content_type}</span><strong>{event.title}</strong><span>{event.instance_name}</span><small>{eventDate(event.starts_at)}</small></button>)}</div></div>}
          {active && !upcoming.length && !past.length && <div className="loot-empty">The active event is highlighted above.</div>}
          {!active && !upcoming.length && !past.length && <div className="loot-empty">No events yet. {officer ? "Create the first raid or dungeon above." : "An officer will schedule one soon."}</div>}
        </section>
        {selected && <div id="loot-event-details" className="loot-selected-event-header"><div><span className="loot-eyebrow">SELECTED {selected.content_type} · {selected.status.toUpperCase()}</span><h2>{selected.title}</h2><p>{selected.instance_name} · {eventDate(selected.starts_at)}</p></div>{officer && <div className="loot-inline">{selected.status === "upcoming" && <button className="loot-primary" onClick={() => changeStatus(selected, "open")}>Open reservations</button>}{selected.status === "open" && <button className="loot-subtle" onClick={() => changeStatus(selected, "closed")}><LockKeyhole size={15} /> Close event</button>}<button className="loot-subtle" onClick={exportCsv} aria-label={`Download reservations CSV for ${selected.title}`}><Download size={15} /> CSV</button>{owner && <button className="loot-danger" disabled={busy} onClick={() => void deleteEvent(selected)} aria-label={`Delete ${selected.title}`}><Trash2 size={15} /> Delete event</button>}</div>}</div>}
        {selected && (eventReady ? <div className="loot-workspace"><div className="loot-primary-column">
          {!profile && <section className="loot-card loot-profile-callout"><UserRound size={23} /><div><h2>Set up your character</h2><p>Add your WoW character and class in profile settings before reserving.</p></div><button className="loot-primary" onClick={() => setProfileOpen(true)}>Open profile settings</button></section>}
          {selected && <details className="loot-card loot-reserve-panel" key={selected.id} open>
            <summary className="loot-reserve-summary"><div><span className="loot-eyebrow">{selected.content_type} · {selected.instance_name}</span><h2>Loot for {selected.instance_name}</h2></div><span className="loot-reserve-count">{items.length ? `${items.length} items · ${bosses.length} bosses` : bosses.length ? `${bosses.length} bosses · drops pending` : "Loot pending"}</span></summary>
            <div className="loot-reserve-content">
            {items.length > 0 && <p className="loot-panel-copy">{selected.status === "open" ? `Choose up to ${selected.reserve_limit} items for ${profile?.character_name || "your character"}. Your choices are saved immediately.` : selected.status === "upcoming" ? "Reservations are not open yet. Browse the loot below." : "This event is closed. Browse its loot history below."}</p>}
            {items.some((item) => item.source === "everloot") && <p className="loot-panel-copy">Everloot drop reports may have fewer than three independent reporters. Check the linked item record for its evidence.</p>}
            {(items.length > 0 || bosses.length > 0) && <label className="loot-search"><Search size={18} aria-hidden="true" /><span className="loot-sr-only">Search items and bosses</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search item or boss" /></label>}
            {groups.length ? groups.map(([boss, group], index) => { const bossRecord = bosses.find((entry) => entry.name === boss); const portraitIndex = bossRecord?.npc_id ? (bossPortraits.portraits as Record<string, number>)[String(bossRecord.npc_id)] : undefined; const portraitStyle = portraitIndex === undefined ? undefined : { backgroundImage: "url(/loot/boss-portraits.png)", backgroundSize: `${bossPortraits.columns * 44}px ${bossPortraits.rows * 44}px`, backgroundPosition: `-${(portraitIndex % bossPortraits.columns) * 44}px -${Math.floor(portraitIndex / bossPortraits.columns) * 44}px` }; return <details className="loot-boss" key={boss} open={index === 0}><summary><span className="loot-boss-identity"><span className="loot-boss-art" style={portraitStyle}>{portraitIndex === undefined ? bossRecord?.icon_url ? <img src={bossRecord.icon_url} alt="" loading="lazy" onError={(event) => { event.currentTarget.style.display = "none"; }} /> : <Shield size={22} aria-hidden="true" /> : null}</span><span>{boss}</span></span><span>{group.length} {group.length === 1 ? "item" : "items"}</span></summary>
              {!group.length && <div className="loot-boss-empty">No items are in the guild catalog for this boss yet.</div>}
              {group.map((item) => {
                const priorityPosition = (userId: string) => {
                  const index = priority.findIndex((entry) => entry.user_id === userId);
                  return index < 0 ? Number.MAX_SAFE_INTEGER : index;
                };
                const contenders = reservations.filter((value) => value.item_id === item.id)
                  .sort((a, b) => Number(Boolean(a.fulfilled_at)) - Number(Boolean(b.fulfilled_at)) || priorityPosition(a.user_id) - priorityPosition(b.user_id));
                const own = contenders.find((value) => value.user_id === user.id);
                const winners = contenders.filter((value) => value.fulfilled_at);
                const nextWinner = contenders.find((value) => !value.fulfilled_at);
                return <div className="loot-item-block" key={item.id}><div className="loot-item">
                  <ItemArt item={item} />
                  <div className="loot-item-info"><b>{item.name}</b><small>{contenders.length ? `${contenders.length} ${contenders.length === 1 ? "person" : "people"} reserved` : "No reservations yet"}{winners.length ? ` · ${winners.map((value) => value.character_name).join(", ")} won` : ""}{item.source === "everloot" && item.wow_item_id ? <> · <a href={`https://everloot.app/database/items/${item.wow_item_id}`} target="_blank" rel="noreferrer">Everloot item record</a></> : item.source === "dungeonjournal" ? " · Dungeon Journal" : ""}</small></div>
                  {own ? own.fulfilled_at ? <span className="loot-won"><Check size={15} /> Won</span> : <button className="loot-reserved" aria-label={`Cancel reservation for ${item.name}`} disabled={selected.status !== "open" || busy} onClick={() => cancelReserve(own.id)}>{pendingItemId === item.id ? <LoaderCircle className="loot-spinner" size={15} aria-hidden="true" /> : <Check size={15} />} Reserved · remove</button> : <button className="loot-small" aria-label={`Reserve ${item.name}`} disabled={selected.status !== "open" || mine.length >= selected.reserve_limit || busy || !profile} onClick={() => reserve(item)}>{pendingItemId === item.id && <LoaderCircle className="loot-spinner" size={15} aria-hidden="true" />} Reserve</button>}
                  {developer && selected.status !== "closed" && !contenders.length && <button className="loot-icon-button" onClick={() => removeItem(item)} aria-label={`Remove ${item.name}`}><Trash2 size={15} /></button>}
                </div>{officer && contenders.length > 0 && <div className="loot-contenders">{contenders.map((entry) => <div key={entry.id}><span>{entry.character_name}{entry.fulfilled_at ? " · awarded" : ` · priority #${priorityPosition(entry.user_id) + 1}${entry.id === nextWinner?.id ? " · next eligible" : ""}`}</span>{selected.status === "open" && entry.id === nextWinner?.id && <button className="loot-subtle" disabled={busy || !priorityInitialized} title={!priorityInitialized ? "Set the starting priority order first" : undefined} onClick={() => award(entry, item)}>Award drop</button>}</div>)}</div>}</div>;
              })}
            </details>; }) : <div className="loot-empty loot-empty-catalog">{search && (items.length || bosses.length) ? "No matching items or bosses." : <><strong>No loot is available for {selected.instance_name} yet.</strong><p>A developer can import the updated Dungeon Journal file or sync Everloot in Catalog maintenance.</p>{catalogStatus && developer && <p role="status">{catalogStatus}</p>}</>}</div>}
            </div>
          </details>}
        </div><aside className="loot-secondary-column">
          {selected && <section className="loot-card loot-my-card"><div className="loot-section-title"><h2>My reservations</h2><span>{mine.length} / {selected.reserve_limit}</span></div>{mine.length ? mine.map((entry) => {
            const item = items.find((value) => value.id === entry.item_id);
            return <div className="loot-my-row" key={entry.id}>{item ? <ItemArt item={item} small /> : <div className="loot-my-art"><Package size={18} aria-hidden="true" /></div>}<span>{item?.name || "Item"}<small>{entry.fulfilled_at ? "Awarded" : "Reserved"}</small></span>{selected.status === "open" && !entry.fulfilled_at && <button disabled={busy} onClick={() => cancelReserve(entry.id)} aria-label={`Cancel reservation for ${item?.name || "item"}`}>{pendingItemId === item?.id ? <LoaderCircle className="loot-spinner" size={16} aria-hidden="true" /> : "×"}</button>}</div>;
          }) : <p>No items chosen for this event.</p>}</section>}
          {officer && <section className="loot-card loot-admin-card">
            <h2>Officer controls</h2>
            {selected && <details><summary>Edit selected {selected.content_type}: {selected.title}</summary><EventEditor key={selected.id} event={selected} busy={busy} hasAwards={reservations.some((entry) => entry.fulfilled_at !== null)} onSave={(edits) => editEvent(selected, edits)} /></details>}
          </section>}
          {developer && selected && selected.status !== "closed" && <section className="loot-card loot-dev-card">
            <span className="loot-eyebrow">DEVELOPER ONLY</span>
            <h2>Catalog maintenance</h2>
            <p>Import your updated Dungeon Journal file or sync Everloot reports. The file import updates the shared guild catalog.</p>
            <label>Dungeon Journal data file
              <input type="file" accept=".lua" disabled={busy} onChange={(event) => void importDungeonJournal(event)} aria-describedby="loot-journal-hint" />
            </label>
            <p id="loot-journal-hint" className="loot-field-hint">Choose World of Warcraft/_forever_/Interface/AddOns/ForeverDungeonJournal/Data/Dungeons.lua after updating the addon.</p>
            <div className="loot-sync-controls">
              <label>Everloot instance name
                <span className="loot-input-wrap"><input list="loot-sync-instances" value={syncInstance} onChange={(event) => setSyncInstance(event.target.value)} minLength={2} maxLength={100} autoComplete="off" aria-describedby="loot-sync-hint" placeholder="Search Everloot instances" />{syncSearching && <LoaderCircle className="loot-spinner loot-input-spinner" aria-hidden="true" />}</span>
              </label>
              <datalist id="loot-sync-instances">{[...new Set(syncSuggestions.map((value) => value.name))].map((name) => <option key={name} value={name} />)}</datalist>
              <p id="loot-sync-hint" className="loot-field-hint" role="status">{syncHint || "This sync adds confirmed drops to the selected event."}</p>
              <button className="loot-subtle" type="button" disabled={busy || syncInstance.trim().length < 2} onClick={() => void syncCatalog()}>{syncing && <LoaderCircle className="loot-spinner" size={16} aria-hidden="true" />} Sync observed boss drops</button>
            </div>
            {catalogStatus && <p className="loot-panel-copy" role="status">{catalogStatus}</p>}
            <form onSubmit={addItem}>
              <div className="loot-item-autocomplete"><label>Item name<span className="loot-input-wrap"><input required minLength={2} maxLength={120} autoComplete="off" value={itemName} onChange={(event) => { itemSelectionRequest.current++; setItemName(event.target.value); setItemId(""); setVerifiedId(null); setIconUrl(null); setSuggestions([]); }} placeholder="Search Everloot items" />{itemSearching && <LoaderCircle className="loot-spinner loot-input-spinner" aria-hidden="true" />}</span></label>{suggestions.length > 0 && <div className="loot-suggestions" role="group" aria-label="Everloot item suggestions">{suggestions.map((suggestion) => <button key={suggestion.id} type="button" onClick={() => void selectSuggestion(suggestion)}>{suggestion.name}</button>)}</div>}{searchHint && <small>{searchHint}</small>}{verifiedId !== null && <small>Everloot item selected {iconUrl ? "· picture found" : "· no picture available yet"}</small>}</div>
              <label>Boss<input maxLength={100} value={itemBoss} onChange={(event) => setItemBoss(event.target.value)} placeholder="Boss name" /></label>
              <button className="loot-small" disabled={busy}><Plus size={15} /> Add to event</button>
              <details><summary>Advanced: exact item ID</summary><div className="loot-inline"><label className="loot-sr-only" htmlFor="loot-advanced-item-id">Exact item ID</label><input id="loot-advanced-item-id" type="number" min={1} value={itemId} onChange={(event) => { itemSelectionRequest.current++; setItemId(event.target.value); setVerifiedId(null); setIconUrl(null); }} placeholder="Item ID" /><button type="button" className="loot-subtle" disabled={busy || !itemId} onClick={lookupId}>Look up</button></div></details>
            </form>
          </section>}
        </aside></div> : <div className="loot-card loot-loading" role="status"><LoaderCircle className="loot-spinner" size={22} aria-hidden="true" /> Loading {selected.content_type} loot…</div>)}
      </>}
    </main>
    {profileOpen && member && <div className="loot-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setProfileOpen(false); }}><section ref={profileDialog} className="loot-profile-modal" role="dialog" aria-modal="true" aria-labelledby="loot-profile-title"><div className="loot-section-title"><h2 id="loot-profile-title"><UserRound size={21} /> Profile settings</h2><button className="loot-icon-button" onClick={() => setProfileOpen(false)} aria-label="Close profile settings">×</button></div><p>Your Discord account identifies you in the guild. Your character and class appear on reservations and the priority list.</p><div className="loot-discord-identity"><span>DISCORD ACCOUNT</span><strong>{member.display_name}</strong></div><form onSubmit={saveProfile}><label>WoW character name<input required minLength={2} maxLength={40} autoFocus value={profileName} onChange={(event) => setProfileName(event.target.value)} placeholder="Your main character" /></label><fieldset className="loot-class-fieldset"><legend>Class</legend><div className="loot-class-grid">{classes.map((name) => <label key={name} className={`loot-class-choice${profileClass === name ? " is-selected" : ""}`}><input type="radio" name="loot-class" value={name} checked={profileClass === name} onChange={() => setProfileClass(name)} required /><ClassIcon name={name} large /><span>{name}</span></label>)}</div></fieldset><button className="loot-primary">Save profile</button></form></section></div>}
    <footer className="loot-footer"><span>plx guild loot · not affiliated with Blizzard Entertainment</span><span>Dungeon data from <a href="https://www.curseforge.com/wow/addons/dungeonjournal" target="_blank" rel="noreferrer">Dungeon Journal by Exehn</a> · player reports from <a href="https://everloot.app" target="_blank" rel="noreferrer">Everloot</a>, CC BY-SA 4.0 · class icons via <a href="https://raider.io" target="_blank" rel="noreferrer">Raider.IO</a> · game art © Blizzard</span></footer>
  </div>;
}
