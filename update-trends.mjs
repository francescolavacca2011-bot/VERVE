// update-trends.mjs — Motore giornaliero Verve (Film, Serie TV, Giochi Normali & Giochi Gratis + Trailer + Storico 7 giorni)
import { readFile, writeFile } from "node:fs/promises";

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
const HISTORY_DAYS_LIMIT = 7;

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

// 1. Giochi normali (a pagamento / standard) senza minuti
async function fetchNormalGames() {
  const res = await fetch("https://steamspy.com/api.php?request=top100in2weeks");
  if (!res.ok) throw new Error(`SteamSpy error: ${res.status}`);
  const raw = await res.json();
  const list = Object.values(raw || {}).sort((a, b) => Number(b.ccu || 0) - Number(a.ccu || 0));
  const maxCcu = Math.max(1, Number(list[0]?.ccu || 1));

  const trailerCache = new Map();
  for (const g of list.slice(0, 15)) {
    if (g.appid) {
      const videoUrl = await fetchSteamTrailer(g.appid);
      if (videoUrl) trailerCache.set(g.appid, videoUrl);
    }
  }

  const featuredPaidGames = [
    { id: "featured-game-1", title: "Grand Theft Auto VI", score: 98, trailerUrl: null },
    { id: "featured-game-2", title: "God of War Ragnarök", score: 93, trailerUrl: null },
    { id: "featured-game-3", title: "Forza Horizon 5", score: 92, trailerUrl: null },
    { id: "featured-game-4", title: "Mario Kart 8 Deluxe", score: 95, trailerUrl: null },
    { id: "featured-game-5", title: "The Legend of Zelda: Tears of the Kingdom", score: 96, trailerUrl: null }
  ];

  const out = [];
  const offsets = { IT: 0, FR: 2, ES: 4, EN: 1, GL: 0 };

  for (const c of REGIONS) {
    const start = offsets[c] || 0;
    const pcSlice = list.slice(start, start + (LIMIT_PER_BUCKET - featuredPaidGames.length)).map((g, idx) => {
      const score = Math.min(100, Math.max(55, Math.round(62 + (Number(g.ccu || 1) / maxCcu) * 38 - idx * 0.2)));
      return {
        id: `game-paid-${c}-${g.appid}-${idx}`,
        c,
        cat: "game",
        gameType: "paid",
        isFree: false,
        title: g.name || "Game",
        score,
        trailerUrl: trailerCache.get(g.appid) || null
      };
    });

    const featuredSlice = featuredPaidGames.map((item, idx) => ({
      id: `${item.id}-${c}-${idx}`,
      c,
      cat: "game",
      gameType: "paid",
      isFree: false,
      title: item.title,
      score: item.score,
      trailerUrl: item.trailerUrl
    }));

    out.push(...featuredSlice, ...pcSlice);
  }

  return out;
}

// 1b. Top 10 Giochi Gratis (sempre cat: "game", gameType: "free", senza minuti)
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
        id: `game-free-${c}-${idx + 1}`,
        c,
        cat: "game",
        gameType: "free",
        isFree: true,
        title: item.title,
        score,
        rank: idx + 1,
        trailerUrl: trailerCache.get(item.appid) || null
      });
    });
  }

  return out;
}

// 2. Serie TV reali (TVMaze pubblico, zero API key) con durata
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

// 3. Film reali dalle classifiche Apple iTunes RSS per paese con durata e trailer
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

// 4. Aggiorna lo storico leggero degli ultimi 7 giorni per il Wrapped settimanale
async function updateWeeklyHistory(items, updatedAt) {
  const todayKey = updatedAt.slice(0, 10); // YYYY-MM-DD
  let history = { updatedAt, days: [] };

  try {
    const rawHistory = await readFile("./trends-history.json", "utf8");
    const parsed = JSON.parse(rawHistory);
    if (parsed && Array.isArray(parsed.days)) {
      history = parsed;
    }
  } catch {
    // Primo avvio: trends-history.json non esiste ancora
  }

  // Calcola la posizione progressiva per regione e categoria (o sotto-tipo gioco)
  const counters = new Map();
  const compactEntries = items.map(item => {
    const bucketKey = `${item.c}:${item.cat}:${item.gameType || "default"}`;
    const nextRank = (counters.get(bucketKey) || 0) + 1;
    counters.set(bucketKey, nextRank);

    return {
      id: item.id,
      c: item.c,
      cat: item.cat,
      gameType: item.gameType || null,
      title: item.title,
      rank: nextRank,
      score: item.score
    };
  });

  // Sostituisce lo snapshot odierno se già presente e mantiene solo gli ultimi 7 giorni
  const filteredDays = history.days.filter(d => d && d.date !== todayKey);
  filteredDays.push({
    date: todayKey,
    entries: compactEntries
  });

  filteredDays.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const recentDays = filteredDays.slice(-HISTORY_DAYS_LIMIT);

  await writeFile(
    "./trends-history.json",
    JSON.stringify(
      {
        updatedAt,
        days: recentDays
      },
      null,
      2
    ),
    "utf8"
  );

  return recentDays.length;
}

async function main() {
  const [movies, series, normalGames, freeGames] = await Promise.all([
    fetchMovies(),
    fetchSeries(),
    fetchNormalGames(),
    fetchFreeGamesTop10()
  ]);

  const items = [...movies, ...series, ...normalGames, ...freeGames];
  const updatedAt = new Date().toISOString();

  await writeFile(
    "./trends-daily.json",
    JSON.stringify(
      {
        updatedAt,
        items
      },
      null,
      2
    ),
    "utf8"
  );

  const savedDays = await updateWeeklyHistory(items, updatedAt);

  console.log(
    `Aggiornato trends-daily.json (${items.length} titoli: ${movies.length} film, ${series.length} serie, ${normalGames.length} giochi normali, ${freeGames.length} giochi gratis) e trends-history.json (${savedDays}/${HISTORY_DAYS_LIMIT} giorni salvati).`
  );
}

main().catch(err => {
  console.error(err.message);
  process.exit(1);
});
