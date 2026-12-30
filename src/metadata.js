var PlaylistMatchMetadata = (function () {
  const day = 86400000;
  const normalize = value => value.trim().toLowerCase().replace(/\s+/g, " ");
  const quote = value => '"' + value.replace(/(["\\])/g, "\\$1") + '"';

  function lastFm(key, request) {
    return {
      id: "lastfm",
      async lookup({ title, artists }, signal) {
        const query = new URLSearchParams({
          method: "track.getTopTags", artist: artists[0], track: title, api_key: key, format: "json"
        });
        const data = await request("https://ws.audioscrobbler.com/2.0/?" + query, { signal });
        if (data.error === 29) throw Error("Rate limited");
        if (data.error === 6 || data.toptags === "") return [];
        if (data.error || !Array.isArray(data.toptags?.tag)) throw Error("Invalid Last.fm response");
        return data.toptags.tag;
      }
    };
  }

  // Only supply a transport that preserves the identifying User-Agent.
  function musicBrainz(request) {
    return {
      id: "musicbrainz",
      async lookup({ title, artists }, signal) {
        const query = new URLSearchParams({
          query: "recording:" + quote(title) + " AND artistname:" + quote(artists[0]),
          fmt: "json", limit: 5
        });
        const data = await request("https://musicbrainz.org/ws/2/recording/?" + query, {
          signal, headers: { "User-Agent": "PlaylistMatch/0.1.0 (https://github.com/tperich/playlist-match)" }
        });
        if (!Array.isArray(data.recordings)) throw Error("Invalid MusicBrainz response");
        const match = data.recordings.find(row => normalize(row.title) === normalize(title) &&
          row["artist-credit"]?.some(credit => normalize(credit.artist.name) === normalize(artists[0])));
        return match?.tags || [];
      }
    };
  }

  async function fetchJson(url, options) {
    const response = await fetch(url, { ...options, credentials: "omit", referrerPolicy: "no-referrer" });
    if (!response.ok) throw Error("Provider HTTP " + response.status);
    return response.json();
  }

  function create(engine, storage, { now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), timeout = 8000 } = {}) {
    const pending = new Map();
    const queues = new Map();

    function schedule(provider, song) {
      const previous = queues.get(provider.id) || Promise.resolve();
      const result = previous.then(async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeout);
        try {
          return await provider.lookup(song, controller.signal);
        } finally {
          clearTimeout(timer);
        }
      });
      // Leave a full second after completion, even on failed requests.
      queues.set(provider.id, result.then(() => sleep(1100), () => sleep(1100)));
      return result;
    }

    function read(provider, song) {
      const key = "playlistmatch:v1:" + JSON.stringify([provider.id, normalize(song.title), normalize(song.artists[0])]);
      if (pending.has(key)) return pending.get(key);
      try {
        const cached = JSON.parse(storage.getItem(key));
        if (cached?.expires > now() && Array.isArray(cached.tags)) return Promise.resolve({ tags: cached.tags, cached: true });
      } catch { /* Storage may be disabled or corrupt. */ }

      const task = schedule(provider, song).then(rows => {
        const tags = rows.filter(row => typeof row?.name === "string" && Number.isFinite(Number(row.count)) && Number(row.count) > 0);
        const expires = now() + (tags.length ? 7 * day : day);
        try {
          storage.setItem(key, JSON.stringify({ tags, expires }));
        } catch { /* A full cache still permits in-memory matching. */ }
        return { tags, cached: false };
      }).catch(() => ({ tags: [], failed: true })).finally(() => pending.delete(key));
      pending.set(key, task);
      return task;
    }

    async function lookup(song, providers) {
      if (!song?.title || !song.artists?.[0]) return { genres: [], failed: [], cached: [] };
      const results = await Promise.all(providers.map(provider => read(provider, song)));
      const tags = results.flatMap(({ tags }) => {
        const peak = tags.reduce((max, tag) => Math.max(max, Number(tag.count)), 0);
        return tags.map(tag => ({ name: tag.name, weight: Number(tag.count) / peak }));
      });
      const names = flag => providers.filter((_, index) => results[index][flag]).map(provider => provider.id);
      return {
        genres: Object.entries(engine.buildProfile(tags)).map(([name, weight]) => ({ name, weight })),
        failed: names("failed"), cached: names("cached")
      };
    }
    return { lookup };
  }

  return { create, lastFm, musicBrainz, fetchJson };
})();

if (typeof module !== "undefined" && module.exports) module.exports = PlaylistMatchMetadata;
