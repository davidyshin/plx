import { useMemo, useState, type FormEvent } from "react";
import { CalendarDays, Check, Download, History, LockKeyhole, Package, Plus, Search, Shuffle, Sparkles, UserRound } from "lucide-react";
import "./loot.css";

type DemoItem = { id: number; name: string; boss: string; icon?: string; eventId?: number };
type DemoEvent = { id: number; title: string; instance: string; content_type: "raid" | "dungeon"; status: "upcoming" | "open" | "closed" };
const catalog: DemoItem[] = [
  { id: 17075, name: "Vis'kag the Bloodletter", boss: "Onyxia" },
  { id: 17078, name: "Sapphiron Drape", boss: "Onyxia" },
  { id: 17068, name: "Deathbringer", boss: "Onyxia" },
];

export default function LootDemo() {
  const [events, setEvents] = useState<DemoEvent[]>([
    { id: 1, title: "Friday raid night", instance: "Onyxia's Lair", content_type: "raid", status: "open" },
    { id: 2, title: "Last week's raid", instance: "Onyxia's Lair", content_type: "raid", status: "closed" },
    { id: 3, title: "Blackrock dungeon run", instance: "Blackrock Depths", content_type: "dungeon", status: "upcoming" },
  ]);
  const [selectedId, setSelectedId] = useState(1);
  const [items, setItems] = useState<DemoItem[]>(catalog.slice(0, 2).map((item) => ({ ...item, eventId: 1 })));
  const [reserves, setReserves] = useState<number[]>([]);
  const [awarded, setAwarded] = useState<number[]>([]);
  const [profileOpen, setProfileOpen] = useState(false);
  const [newType, setNewType] = useState<"raid" | "dungeon">("raid");
  const [newInstance, setNewInstance] = useState("");
  const [priority, setPriority] = useState(["Mira", "Aster"]);
  const [priorityInitialized, setPriorityInitialized] = useState(false);
  const [character, setCharacter] = useState("YourCharacter");
  const [className, setClassName] = useState("Mage");
  const [search, setSearch] = useState("");
  const [itemName, setItemName] = useState("");
  const [boss, setBoss] = useState("");
  const [chosen, setChosen] = useState<number | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [notice, setNotice] = useState("");
  const event = events.find((value) => value.id === selectedId)!;
  const active = events.find((value) => value.status === "open");
  const visibleItems = items.filter((item) => item.eventId === selectedId);
  const myReserves = reserves.filter((id) => visibleItems.some((item) => item.id === id));
  const suggestions = useMemo(() => itemName.length >= 2 && chosen === null ? catalog.filter((value) => value.name.toLowerCase().includes(itemName.toLowerCase())) : [], [itemName, chosen]);
  const groups = useMemo(() => {
    const result = new Map<string, DemoItem[]>();
    items.filter((item) => item.eventId === selectedId && `${item.name} ${item.boss}`.toLowerCase().includes(search.toLowerCase())).forEach((item) => result.set(item.boss, [...(result.get(item.boss) || []), item]));
    return [...result.entries()];
  }, [items, search, selectedId]);

  function notify(message: string) { setNotice(message); setTimeout(() => setNotice(""), 4500); }
  function reserve(id: number) {
    if (event.status !== "open") return;
    if (awarded.includes(id)) return;
    if (reserves.includes(id)) { setReserves((current) => current.filter((value) => value !== id)); notify("Reservation removed"); return; }
    if (myReserves.length >= 2) { notify("You have used both reservations"); return; }
    if (!character.trim() || !className) { notify("Save your character and class first"); return; }
    setReserves((current) => [...current, id]);
    if (!priority.includes(character)) setPriority((current) => [...current, character]);
    notify(`${visibleItems.find((item) => item.id === id)?.name} reserved for ${character}`);
  }
  function addItem(eventSubmit: FormEvent) {
    eventSubmit.preventDefault();
    if (visibleItems.some((item) => item.name.toLowerCase() === itemName.trim().toLowerCase())) { notify("Item already in this event"); return; }
    setItems((current) => [...current, { id: chosen ?? Date.now(), name: itemName.trim(), boss: boss.trim() || "Other drops", eventId: selectedId }]);
    notify(`${itemName.trim()} added to the event`); setItemName(""); setBoss(""); setChosen(null);
  }
  function award(id: number) {
    if (!priorityInitialized) { notify("Set the starting priority order first"); return; }
    if (!confirm(`Mark ${visibleItems.find((item) => item.id === id)?.name} as awarded to ${character}?`)) return;
    setAwarded((current) => [...current, id]);
    setPriority((current) => [...current.filter((name) => name !== character), character]);
    notify("Item awarded. Winner moved to the end of priority.");
  }
  function shuffle() {
    if (priorityInitialized || !confirm("Set the guild starting priority order once?")) return;
    const list = [...priority];
    for (let index = list.length - 1; index > 0; index--) { const pick = Math.floor(Math.random() * (index + 1)); [list[index], list[pick]] = [list[pick], list[index]]; }
    setPriority(list); setPriorityInitialized(true); notify("Guild priority order initialized");
  }
  function changeStatus(status: "open" | "closed") {
    if (!confirm(status === "open" ? "Open reservations for this event?" : "Close this event's reservations?")) return;
    setEvents((current) => current.map((value) => value.id === selectedId ? { ...value, status } : value));
    notify(status === "open" ? "Reservations are open" : "Event closed");
  }
  function createEvent(eventSubmit: FormEvent) {
    eventSubmit.preventDefault();
    const id = Date.now();
    setEvents((current) => [...current, { id, title: newTitle.trim(), instance: newInstance.trim(), content_type: newType, status: "upcoming" }]);
    setSelectedId(id); setNewTitle(""); setNewInstance(""); notify("Upcoming event created");
  }

  return <div className="loot-app">
    <header className="loot-header"><a className="loot-brand" href="/"><img src="/paddington-bear-logo.png" alt="" /><span>plx <small>guild loot</small></span></a><nav><a href="/">roster</a><a className="active" href="/loot/?demo=1">loot events</a></nav><button className="loot-subtle" onClick={() => setProfileOpen(true)}><UserRound size={16} /> My menu · {character}</button></header>
    {notice && <div className="loot-toast" role="status"><Check size={18} /><span>{notice}</span><button onClick={() => setNotice("")} aria-label="Dismiss notification">×</button></div>}
    <main className="loot-main"><div className="loot-topline"><span>LOCAL SAMPLE PREVIEW</span><span>Previewing as guild developer</span></div>
      <section className={`loot-event-hero ${event.status === "open" ? "is-open" : ""}`}><div><span className="loot-eyebrow"><CalendarDays size={15} /> {event.status === "open" ? "RESERVATIONS OPEN" : event.status === "closed" ? "PAST EVENT" : "UPCOMING EVENT"}</span><h1>{event.title}</h1><p>{event.content_type} · {event.instance} · Fri, Dec 11 · 8:00 PM</p><span className="loot-hero-note">{event.status === "open" ? "2 reservations per character · choose from this event's loot below" : "Reservations are not available for this event."}</span></div><div className="loot-hero-side"><strong>{myReserves.length + (event.id === 1 ? 2 : 0)}</strong><span>reservations made</span></div></section>
      <div className="loot-event-switch"><div className="loot-event-tabs">{active && <button className={selectedId === active.id ? "selected" : ""} onClick={() => setSelectedId(active.id)}><Sparkles size={15} /> Open event</button>}{events.filter((value) => value.status === "upcoming").map((value) => <button key={value.id} className={selectedId === value.id ? "selected" : ""} onClick={() => setSelectedId(value.id)}>Upcoming · {value.title}</button>)}<details className="loot-history"><summary><History size={15} /> History</summary><div>{events.filter((value) => value.status === "closed").map((value) => <button key={value.id} onClick={() => setSelectedId(value.id)}>{value.title}</button>)}</div></details></div><div className="loot-inline">{event.status === "upcoming" && <button className="loot-primary" disabled={Boolean(active)} onClick={() => changeStatus("open")}>Open reservations</button>}{event.status === "open" && <button className="loot-subtle" onClick={() => changeStatus("closed")}><LockKeyhole size={15} /> Close event</button>}<button className="loot-subtle" onClick={() => notify("CSV export is available in the live app")}><Download size={15} /> CSV</button></div></div>
      <div className="loot-workspace"><div className="loot-primary-column">        <section className="loot-card loot-reserve-panel"><div className="loot-section-title"><div><span className="loot-eyebrow">{event.content_type} · {event.instance}</span><h2>Available reservations</h2></div><span>{visibleItems.length} items</span></div><p className="loot-panel-copy">{event.status === "open" ? `Choose up to 2 items for ${character}. Your choices are saved immediately.` : "This event is read only."}</p><label className="loot-search"><Search size={18} /><input value={search} onChange={(change) => setSearch(change.target.value)} placeholder="Search item or boss" /></label>{groups.map(([name, group]) => <div className="loot-boss" key={name}><h3>{name}</h3>{group.map((item) => <div className="loot-item-block" key={item.id}><div className="loot-item"><div className="loot-item-art">{item.icon ? <img src={item.icon} alt="" /> : <Package size={23} />}</div><div className="loot-item-info"><b>{item.name}</b><small>{awarded.includes(item.id) ? `${character} won` : reserves.includes(item.id) ? "1 person reserved" : "No reservations yet"}</small></div>{awarded.includes(item.id) ? <span className="loot-won"><Check size={15} /> Won</span> : <button className={reserves.includes(item.id) ? "loot-reserved" : "loot-small"} disabled={event.status !== "open" || (!reserves.includes(item.id) && myReserves.length >= 2)} onClick={() => reserve(item.id)}>{reserves.includes(item.id) ? <><Check size={15} /> Reserved · remove</> : "Reserve"}</button>}</div>{reserves.includes(item.id) && event.status === "open" && !awarded.includes(item.id) && <div className="loot-contenders"><div><span>{character}</span><button className="loot-subtle" disabled={!priorityInitialized} onClick={() => award(item.id)}>Mark awarded</button></div></div>}</div>)}</div>)}</section></div>
        <aside className="loot-secondary-column"><section className="loot-card loot-my-card"><div className="loot-section-title"><h2>My reservations</h2><span>{myReserves.length} / 2</span></div>{myReserves.length ? myReserves.map((id) => <div className="loot-my-row" key={id}><Check size={16} /><span>{visibleItems.find((item) => item.id === id)?.name}<small>{awarded.includes(id) ? "Awarded" : "Reserved"}</small></span>{event.status === "open" && !awarded.includes(id) && <button onClick={() => reserve(id)}>×</button>}</div>) : <p>No items chosen for this event.</p>}</section><section className="loot-card loot-priority-card"><div className="loot-section-title"><h2><Shuffle size={18} /> Priority order</h2><span>{priority.length} people</span></div><p>Only people who reserved a dropped item are eligible. The highest eligible reserver wins and moves to the bottom; everyone else keeps their place across events.</p>{priority.map((name, index) => <div className="loot-priority-row" key={name}><strong>{index + 1}</strong><div><b>{name}</b><small>{name === character ? className : "Guild member"} · Discord</small></div></div>)}</section><section className="loot-card loot-admin-card"><h2>Officer controls</h2><details><summary>Create a raid or dungeon event</summary><form onSubmit={createEvent}><label>Event type<select value={newType} onChange={(event) => setNewType(event.target.value as "raid" | "dungeon")}><option value="raid">Raid</option><option value="dungeon">Dungeon</option></select></label><label>Instance<input required value={newInstance} onChange={(event) => setNewInstance(event.target.value)} placeholder="Dungeon or raid name" /></label><label>Event title<input required minLength={3} value={newTitle} onChange={(change) => setNewTitle(change.target.value)} placeholder="Next Friday raid" /></label><button className="loot-primary"><Plus size={15} /> Create event</button></form></details></section><section className="loot-card loot-dev-card"><span className="loot-eyebrow">DEVELOPER ONLY</span><h2>Catalog maintenance</h2><p>Sample autocomplete demonstrates the layout. The live app searches imported Dungeon Journal item data.</p><form onSubmit={addItem}><div className="loot-item-autocomplete"><label>Item name<input required minLength={2} value={itemName} onChange={(change) => { setItemName(change.target.value); setChosen(null); }} placeholder="Try Deathbringer" /></label>{suggestions.length > 0 && <div className="loot-suggestions" role="group" aria-label="Sample item suggestions">{suggestions.map((item) => <button key={item.id} type="button" onClick={() => { setItemName(item.name); setBoss(item.boss); setChosen(item.id); }}>{item.name}</button>)}</div>}</div><label>Boss<input value={boss} onChange={(change) => setBoss(change.target.value)} placeholder="Boss name" /></label><button className="loot-small"><Plus size={15} /> Add to event</button></form></section></aside></div>
      {profileOpen && <div className="loot-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setProfileOpen(false); }}><section className="loot-profile-modal" role="dialog" aria-modal="true" aria-label="Profile settings"><div className="loot-section-title"><h2><UserRound size={20} /> Profile settings</h2><button className="loot-icon-button" onClick={() => setProfileOpen(false)}>×</button></div><div className="loot-discord-identity"><span>DISCORD ACCOUNT</span><strong>YourDiscord</strong></div><form onSubmit={(submit) => { submit.preventDefault(); setProfileOpen(false); notify("Profile saved"); }}><label>WoW character name<input required minLength={2} value={character} onChange={(event) => setCharacter(event.target.value)} /></label><label>Class<select value={className} onChange={(event) => setClassName(event.target.value)}>{["Druid", "Hunter", "Mage", "Paladin", "Priest", "Rogue", "Shaman", "Warlock", "Warrior"].map((name) => <option key={name}>{name}</option>)}</select></label><button className="loot-primary">Save profile</button></form><div className="loot-owner-controls"><span className="loot-eyebrow">GUILD OWNER</span><h3>Starting priority</h3><p>{priorityInitialized ? "The starting order is set." : "Randomize the guild list once before the first loot award."}</p>{!priorityInitialized && <button className="loot-subtle" onClick={shuffle}><Shuffle size={15} /> Randomize starting order</button>}</div></section></div>}
      <p className="loot-demo-note">Sample Classic item names for layout only. No account or reservation request is made in this preview.</p>
    </main><footer className="loot-footer"><span>Local sample preview · changes stay in this browser tab</span><span>Not affiliated with Blizzard Entertainment</span></footer>
  </div>;
}
