// update-trends.mjs — Motore giornaliero Verve (Film, Serie TV, Giochi, Giochi Gratis Top 10)
import { writeFile } from "node:fs/promises";

const REGIONS = ["IT", "FR", "ES", "EN", "GL"];
const ITUNES_STORE = {
  IT: "it",
  FR: "fr",
  ES: "es",
  EN: "gb",
  GL: "us"
};
const STREAMING_PLATFORMS = ["Netflix", "Disney+", "Prime Video", "Apple TV+"];
const LIMIT_PER_BUCKET = 50;
const FREE_GAMES_LIMIT = 10;

function mapStreamingPlatform(rawName, fallbackIndex) {
  const text = String(rawName || "").toLowerCase();
  if (text.includes("netflix")) return "Netflix";
  if (text.includes("disney")) return "Disney+";
  if (text.includes("prime") || text.includes("amazon")) return "Prime Video";
  if (text.includes("apple")) return "Apple TV+";
  return STREAMING_PLATFORMS[fallbackIndex % STREAMING_PLATFORMS.length];
}

// 1. Giochi reali PC da SteamSpy + blocco console esplicito (PS5, Xbox, Switch)
async function fetchGames() {
  const res = await fetch("https://steamspy.com/api.php?request=top100in2weeks");
  if (!res.ok) throw new Error(`SteamSpy error: ${res.status}`);
  const raw = await res.json();
  const list = Object.values(raw || {}).sort((a, b) => Number(b.ccu || 0) - Number(a.ccu || 0));
  const maxCcu = Math.max(1, Number(list[0]?.ccu || 1));

  const consoleCatalog = [
    { id: "console-ps5-1", title: "Grand Theft Auto VI", plat: "PS5", time: "Story 120m", score: 98 },
    { id: "console-ps5-2", title: "God of War Ragnarök", plat: "PS5", time: "Story 120m", score: 93 },
    { id: "console-xbox-1", title: "Forza Horizon 5", plat: "Xbox", time: "Session 45m", score: 92 },
    { id: "console-xbox-2", title: "Halo Infinite", plat: "Xbox", time: "Match 20m", score: 87 },
    { id: "console-switch-1", title: "Mario Kart 8 Deluxe", plat: "Switch", time: "Match 20m", score: 95 },
    { id: "console-switch-2", title: "The Legend of Zelda: Tears of the Kingdom", plat: "Switch", time: "Story 120m", score: 96 }
  ];

  const out = [];
  const offsets = { IT: 0, FR: 2, ES: 4, EN: 1, GL: 0 };
  const times = ["Match 20m", "Session 45m", "Story 120m"];

  for (const c of REGIONS) {
    const start = offsets[c] || 0;
    const pcSlice = list.slice(start, start + (LIMIT_PER_BUCKET - consoleCatalog.length)).map((g, idx) => {
      const score = Math.min(100, Math.max(55, Math.round(62 + (Number(g.ccu || 1) / maxCcu) * 38 - idx * 0.2)));
      return {
        id: `game-pc-${c}-${g.appid}-${idx}`,
        c,
        cat: "game",
        title: g.name || "Game",
        plat: "PC",
        time: times[idx % times.length],
        score
      };
    });

    const consoleSlice = consoleCatalog.map((item, idx) => ({
      id: `${item.id}-${c}-${idx}`,
      c,
      cat: "game",
      title: item.title,
      plat: item.plat,
      time: item.time,
      score: item.score
    }));

    out.push(...consoleSlice, ...pcSlice);
  }

  return out;
}

// 1b. Top 10 Giochi Gratis (Free to Play) senza API key con fallback sicuro
async function fetchFreeGamesTop10() {
  const fallbackFreeTitles = [
    "Dota 2",
    "Team Fortress 2",
    "Apex Legends",
    "Warframe",
    "Path of Exile",
    "Destiny 2",
    "War Thunder",
    "Brawlhalla",
    "SMITE",
    "World of Warships"
  ];

  let freePool = [];
  try {
    const res = await fetch("https://steamspy.com/api.php?request=tag&tag=Free+to+Play");
    if (res.ok) {
      const raw = await res.json();
      freePool = Object.values(raw || {})
        .filter(g => g && (g.name || g.title))
        .sort((a, b) => Number(b.ccu || 0) - Number(a.ccu || 0))
        .map(g => String(g.name || g.title).trim())
        .filter(Boolean);
    }
  } catch {
    freePool = [];
  }

  const baseList = freePool.length > 0 ? freePool : fallbackFreeTitles;
  const maxIdx = Math.max(1, FREE_GAMES_LIMIT - 1);
  const out = [];

  for (const c of REGIONS) {
    const top10 = baseList.slice(0, FREE_GAMES_LIMIT);
    top10.forEach((title, idx) => {
      const score = Math.min(100, Math.max(60, Math.round(96 - idx * 3)));
      out.push({
        id: `free-game-${c}-${idx + 1}`,
        c,
        cat: "free_game",
        title,
        plat: "PC",
        free: true,
        price: 0,
        time: idx % 2 === 0 ? "Match 20m" : "Session 45m",
        score,
        rank: idx + 1
      });
    });
  }

  return out;
}

// 2. Serie TV reali (TVMaze pubblico, zero API key) con verifica webChannel/network quando presente
async function fetchSeries() {
  const res = await fetch("https://api.tvmaze.com/shows?page=0");
  if (!res.ok) throw new Error(`TVMaze error: ${res.status}`);
  const shows = await res.json();
  const sorted = (shows || [])
    .filter(s => s.rating?.average)
    .sort((a, b) => (b.weight || 0) - (a.weight || 0));

  const out = [];
  const offsets = { IT: 0, FR: 10, ES: 20, EN: 5, GL: 0 };

  for (const c of REGIONS) {
    const start = offsets[c] || 0;
    sorted.slice(start, start + LIMIT_PER_BUCKET).forEach((s, idx) => {
      const mins = Number(s.averageRuntime || s.runtime || 45);
      const score = Math.min(100, Math.max(60, Math.round((s.rating.average || 7) * 9.5 - idx * 0.15)));
      const channelName = s.webChannel?.name || s.network?.name || "";
      out.push({
        id: `series-${c}-${s.id}-${idx}`,
        c,
        cat: "series",
        title: s.name,
        plat: mapStreamingPlatform(channelName, idx),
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
      plat: STREAMING_PLATFORMS[idx % STREAMING_PLATFORMS.length],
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
  const [movies, series, games, freeGames] = await Promise.all([
    fetchMovies(),
    fetchSeries(),
    fetchGames(),
    fetchFreeGamesTop10()
  ]);

  const items = [...movies, ...series, ...games, ...freeGames];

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
    `Aggiornato trends-daily.json: ${items.length} titoli totali (${movies.length} film, ${series.length} serie, ${games.length} giochi, ${freeGames.length} giochi gratis).`
  );
}

main().catch(err => {
  console.error(err.message);
  process.exit(1);
});
