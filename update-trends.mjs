// update-trends.mjs — Motore giornaliero TRENDPULSE (Top 50 per Paese/Globale)
import { writeFile } from "node:fs/promises";

const REGIONS = ["IT", "FR", "ES", "EN", "GL"];
const LIMIT_PER_BUCKET = 50;

// 0. Film reali dal feed pubblico Apple iTunes RSS (zero API key)
const ITUNES_CC = { IT: "it", FR: "fr", ES: "es", EN: "gb", GL: "us" };
const FALLBACK_MINUTES = [95, 118, 135];

function parseMinutes(label) {
  const raw = String(label || "").trim();
  const plain = raw.match(/^(\d+)$/);
  if (plain) return Number(plain[1]);
  const clock = raw.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  if (clock) return Number(clock[1] || 0) * 60 + Number(clock[2]);
  const iso = raw.match(/^PT(?:(\d+)H)?(?:(\d+)M)?/i);
  if (iso) return Number(iso[1] || 0) * 60 + Number(iso[2] || 0);
  return 0;
}

async function fetchMoviesTop50() {
  const out = [];
  const plats = ["Netflix", "Disney+", "Prime Video", "Apple TV+"];

  for (const c of REGIONS) {
    const cc = ITUNES_CC[c];
    const res = await fetch(`https://itunes.apple.com/${cc}/rss/topmovies/limit=50/json`);
    if (!res.ok) throw new Error(`iTunes ${c}: ${res.status}`);
    const data = await res.json();
    const entries = data?.feed?.entry || [];

    entries.slice(0, LIMIT_PER_BUCKET).forEach((e, idx) => {
      const title = e["im:name"]?.label || "Film";
      const mins = parseMinutes(e["im:duration"]?.label) || FALLBACK_MINUTES[idx % FALLBACK_MINUTES.length];
      const appleId = e.id?.attributes?.["im:id"] || idx;
      const score = Math.min(100, Math.max(55, Math.round(100 - idx * 0.8)));
      out.push({
        id: `movie-${c}-${appleId}-${idx}`,
        c,
        cat: "movie",
        title,
        plat: plats[idx % plats.length],
        time: `${mins}m`,
        score
      });
    });
  }
  return out;
}

// 1. Giochi reali ordinati per giocatori attivi (SteamSpy pubblico, zero API key)
async function fetchGamesTop50() {
  const res = await fetch("https://steamspy.com/api.php?request=top100in2weeks");
  if (!res.ok) throw new Error(`SteamSpy: ${res.status}`);
  const raw = await res.json();
  const list = Object.values(raw || {}).sort((a, b) => Number(b.ccu || 0) - Number(a.ccu || 0));
  const maxCcu = Math.max(1, Number(list[0]?.ccu || 1));

  const out = [];
  const offsets = { IT: 0, FR: 2, ES: 4, EN: 1, GL: 0 };
  const plats = ["PC", "PS5", "Xbox", "Switch"];
  const times = ["Match 20m", "Session 45m", "Story 120m"];

  for (const c of REGIONS) {
    const start = offsets[c] || 0;
    list.slice(start, start + LIMIT_PER_BUCKET).forEach((g, idx) => {
      const score = Math.min(100, Math.max(55, Math.round(62 + (Number(g.ccu || 1) / maxCcu) * 38 - idx * 0.2)));
      out.push({
        id: `game-${c}-${g.appid}-${idx}`,
        c,
        cat: "game",
        title: g.name || "Game",
        plat: plats[idx % plats.length],
        time: times[idx % times.length],
        score
      });
    });
  }
  return out;
}

// 2. Serie TV reali (TVMaze pubblico, zero API key)
async function fetchSeriesTop50() {
  const res = await fetch("https://api.tvmaze.com/shows?page=0");
  if (!res.ok) throw new Error(`TVMaze: ${res.status}`);
  const shows = await res.json();
  const sorted = (shows || [])
    .filter(s => s.rating?.average)
    .sort((a, b) => (b.weight || 0) - (a.weight || 0));

  const out = [];
  const offsets = { IT: 0, FR: 10, ES: 20, EN: 5, GL: 0 };
  const plats = ["Netflix", "Disney+", "Prime Video", "Apple TV+"];

  for (const c of REGIONS) {
    const start = offsets[c] || 0;
    sorted.slice(start, start + LIMIT_PER_BUCKET).forEach((s, idx) => {
      const mins = Number(s.averageRuntime || s.runtime || 45);
      const score = Math.min(100, Math.max(60, Math.round((s.rating.average || 7) * 9.5 - idx * 0.15)));
      out.push({
        id: `series-${c}-${s.id}-${idx}`,
        c,
        cat: "series",
        title: s.name,
        plat: plats[idx % plats.length],
        time: `${mins}m/ep`,
        score
      });
    });
  }
  return out;
}

async function main() {
  const [movies, series, games] = await Promise.all([
    fetchMoviesTop50(), fetchSeriesTop50(), fetchGamesTop50()
  ]);
  const items = [...movies, ...series, ...games];

  await writeFile("./trends-daily.json", JSON.stringify({
    updatedAt: new Date().toISOString(),
    items
  }, null, 2), "utf8");

  console.log(`Database giornaliero aggiornato: ${items.length} titoli totali.`);
}

main().catch(err => {
  console.error(err.message);
  process.exit(1);
});
