// update-trends.mjs — Motore giornaliero Verve (Film, Serie TV, Giochi, Giochi Gratis + Trailer Gratuiti)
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
const FREE_GAMES_LIMIT = 10;

// Recupera trailer MP4/WebM ufficiale gratuito da Steam Store (solo per i primi giochi per non rallentare il robot)
async function fetchSteamTrailer(appid) {
  if (!appid) return null;
  try {
    const res = await fetch(`https://store.steampowered.com/api/appdetails?appids=${appid}&filters=movies`);
    if (!res.ok) return null;
    const data = await res.json();
    const movies = data?.[String(appid)]?.data?.movies;
    if (Array.isArray(movies) && movies.length > 0) {
      return movies[0]?.mp4?.["480"] || movies[0]?.mp4?.max || movies[0]?.webm?.["480"] || null;
    }
  } catch {
    return null;
  }
  return null;
}

// 1. Giochi reali PC da SteamSpy + trailer ufficiali Steam + blocco console
async function fetchGames() {
  const res = await fetch("https://steamspy.com/api.php?request=top100in2weeks");
  if (!res.ok) throw new Error(`SteamSpy error: ${res.status}`);
  const raw = await res.json();
  const list = Object.values(raw || {}).sort((a, b) => Number(b.ccu || 0) - Number(a.ccu || 0));
  const maxCcu = Math.max(1, Number(list[0]?.ccu || 1));

  // Scarica i trailer ufficiali per i primi 15 giochi PC (così il robot resta veloce e gratuito)
  const trailerCache = new Map();
  for (const g of list.slice(0, 15)) {
    if (g.appid) {
      const videoUrl = await fetchSteamTrailer(g.appid);
      if (videoUrl) trailerCache.set(g.appid, videoUrl);
    }
  }

  const consoleCatalog = [
    { id: "console-ps5-1", title: "Grand Theft Auto VI", time: "Story 120m", score: 98, trailerUrl: null },
    { id: "console-ps5-2", title: "God of War Ragnarök", time: "Story 120m", score: 93, trailerUrl: null },
    { id: "console-xbox-1", title: "Forza Horizon 5", time: "Session 45m", score: 92, trailerUrl: null },
    { id: "console-xbox-2", title: "Halo Infinite", time: "Match 20m", score: 87, trailerUrl: null },
    { id: "console-switch-1", title: "Mario Kart 8 Deluxe", time: "Match 20m", score: 95, trailerUrl: null },
    { id: "console-switch-2", title: "The Legend of Zelda: Tears of the Kingdom", time: "Story 120m", score: 96, trailerUrl: null }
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
        time: times[idx % times.length],
        score,
        trailerUrl: trailerCache.get(g.appid) || null
      };
    });

    const consoleSlice = consoleCatalog.map((item, idx) => ({
      id: `${item.id}-${c}-${idx}`,
      c,
      cat: "game",
      title: item.title,
      time: item.time,
      score: item.score,
      trailerUrl: item.trailerUrl
    }));

    out.push(...consoleSlice, ...pcSlice);
  }

  return out;
}

// 1b. Top 10 Giochi Gratis (Free to Play) con trailer ufficiali Steam
async function fetchFreeGamesTop10() {
  const fallbackFreeTitles = [
    { title: "Dota 2", appid: 570 },
    { title: "Team Fortress 2", appid: 440 },
    { title: "Apex Legends", appid: 1172470 },
    { title: "Warframe", appid: 230410 },
    { title: "Path of Exile", appid: 238960 },
    { title: "Destiny 2", appid: 1085660 },
    { title: "War Thunder", appid: 236390 },
    { title: "Brawlhalla", appid: 291550 },
    { title: "SMITE", appid: 386360 },
    { title: "World of Warships", appid: 552990 }
  ];

  let freePool = [];
  try {
    const res = await fetch("https://steamspy.com/api.php?request=tag&tag=Free+to+Play");
    if (res.ok) {
      const raw = await res.json();
      freePool = Object.values(raw || {})
        .filter(g => g && (g.name || g.title))
        .sort((a, b) => Number(b.ccu || 0) - Number(a.ccu || 0))
        .slice(0, FREE_GAMES_LIMIT)
        .map(g => ({ title: String(g.name || g.title).trim(), appid: g.appid }))
        .filter(g => g.title.length > 0);
    }
  } catch {
    freePool = [];
  }

  const baseList = freePool.length > 0 ? freePool : fallbackFreeTitles;
  const trailerCache = new Map();

  for (const g of baseList) {
    if (g.appid) {
      const videoUrl = await fetchSteamTrailer(g.appid);
      if (videoUrl) trailerCache.set(g.appid, videoUrl);
    }
  }

  const out = [];
  for (const c of REGIONS) {
    baseList.forEach((item, idx) => {
      const score = Math.min(100, Math.max(60, Math.round(96 - idx * 3)));
      out.push({
        id: `free-game-${c}-${idx + 1}`,
        c,
        cat: "free_game",
        title: item.title,
        free: true,
        price: 0,
        time: idx % 2 === 0 ? "Match 20m" : "Session 45m",
        score,
        rank: idx + 1,
        trailerUrl: trailerCache.get(item.appid) || null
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
        time: `${mins}m/ep`,
        score,
        trailerUrl: null
      });
    });
  }
  return out;
}

// 3. Film reali dalle classifiche Apple iTunes RSS per paese (con estrazione anteprima video ufficiale gratuita)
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

    // Estrae il link dell'anteprima video ufficiale Apple se presente nel feed RSS
    const links = Array.isArray(entry?.link) ? entry.link : entry?.link ? [entry.link] : [];
    const previewLink = links.find(l => String(l?.attributes?.type || "").includes("video"));
    const trailerUrl = previewLink?.attributes?.href || null;

    return {
      id: `movie-${c}-${rawId}-${idx}`,
      c,
      cat: "movie",
      title,
      time: times[idx % times.length],
      score,
      trailerUrl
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
