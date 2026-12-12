// update-trends.mjs — Motore giornaliero TRENDPULSE (Film, Serie TV, Giochi)
import { writeFile } from "node:fs/promises";

const REGIONS = ["IT", "FR", "ES", "EN", "GL"];
const ITUNES_STORE = {
  IT: "it",
  FR: "fr",
  ES: "es",
  EN: "gb",
  GL: "us"
};
const LIMIT_PER_BUCKET = 50;

// 1. Giochi reali ordinati per giocatori attivi (SteamSpy pubblico, zero API key)
async function fetchGames() {
  const res = await fetch("https://steamspy.com/api.php?request=top100in2weeks");
  if (!res.ok) throw new Error(`SteamSpy error: ${res.status}`);
  const raw = await res.json();
  const list = Object.values(raw || {}).sort((a, b) => Number(b.ccu || 0) - Number(a.ccu || 0));
  const maxCcu = Math.max(1, Number(list[0]?.ccu || 1));

  const out = [];
  const offsets = { IT: 0, FR: 2, ES: 4, EN: 1, GL: 0 };
  const plats = ["PC", "PS5", "Switch"];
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
async function fetchSeries() {
  const res = await fetch("https://api.tvmaze.com/shows?page=0");
  if (!res.ok) throw new Error(`TVMaze error: ${res.status}`);
  const shows = await res.json();
  const sorted = (shows || [])
    .filter(s => s.rating?.average)
    .sort((a, b) => (b.weight || 0) - (a.weight || 0));

  const out = [];
  const offsets = { IT: 0, FR: 10, ES: 20, EN: 5, GL: 0 };
  const plats = ["Netflix", "Disney+"];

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

// 3. Film reali dalle classifiche Apple iTunes RSS per paese (zero API key)
async function fetchMoviesForRegion(c) {
  const store = ITUNES_STORE[c] || "us";
  const url = `https://itunes.apple.com/${store}/rss/topmovies/limit=${LIMIT_PER_BUCKET}/json`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`iTunes RSS ${c} (${store}) error: ${res.status}`);
  const data = await res.json();
  const entries = data?.feed?.entry || [];

  const plats = ["Netflix", "Disney+"];
  const times = ["88m", "105m", "124m", "142m"];

  return entries.slice(0, LIMIT_PER_BUCKET).map((entry, idx) => {
    const title = entry?.["im:name"]?.label || entry?.title?.label || "Movie";
    const rawId = entry?.id?.attributes?.["im:id"] || idx;
    const score = Math.min(100, Math.max(55, Math.round(98 - idx * 0.8)));

    return {
      id: `movie-${c}-${rawId}-${idx}`,
      c,
      cat: "movie",
      title,
      plat: plats[idx % plats.length],
      time: times[idx % times.length],
      score
    };
  });
}

async function fetchMovies() {
  const results = await Promise.all(REGIONS.map(c => fetchMoviesForRegion(c)));
  return results.flat();
}

async function main() {
  const [movies, series, games] = await Promise.all([
    fetchMovies(),
    fetchSeries(),
    fetchGames()
  ]);

  const items = [...movies, ...series, ...games];

  await writeFile(
    "./trends-daily.json",
    JSON.stringify(
      {
        updatedAt: new Date().toISOString(),
        items
      },
      null,
      2
    ),
    "utf8"
  );

  console.log(
    `Aggiornato trends-daily.json: ${items.length} titoli totali (${movies.length} film, ${series.length} serie, ${games.length} giochi).`
  );
}

main().catch(err => {
  console.error(err.message);
  process.exit(1);
});
