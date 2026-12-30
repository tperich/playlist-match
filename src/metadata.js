var PlaylistMatchMetadata = (function () {
  const day = 86400000;
  const normalize = value => value.trim().toLowerCase().replace(/\s+/g, " ");
  const quote = value => '"' + value.replace(/(["\\])/g, "\\$1") + '"';

  function wikidata(kind, request = fetchJson) {
    if (kind !== "track" && kind !== "artist") throw Error("Unknown lookup type");
    const property = kind === "track" ? "P2207" : "P1902";
    function identifier(song) {
      const uri = kind === "track" ? song.uri : song.artistUri;
      const parts = uri?.split(":");
      if (parts?.length !== 3 || parts[0] !== "spotify" || parts[1] !== kind ||
          !/^[A-Za-z0-9]{22}$/.test(parts[2])) throw Error("Invalid Spotify ID");
      return parts[2];
    }
    return {
      id: "wikidata-" + kind,
      cacheKey: identifier,
      async lookup(song, signal) {
        const match = '?item wdt:' + property + ' "' + identifier(song) + '" .';
        // Resolve labels after matching the optional genre, even for items without genres.
        const query = new URLSearchParams({
          query: 'SELECT DISTINCT ?item ?genre ?genreLabel WHERE { ' + match +
            ' OPTIONAL { ?item wdt:P136 ?genre . } ' +
            'SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } } LIMIT 20',
          format: "json"
        });
        const data = await request("https://query.wikidata.org/sparql?" + query, {
          signal, headers: { [typeof window === "undefined" ? "User-Agent" : "Api-User-Agent"]: "PlaylistMatch/0.2 (https://github.com/tperich/playlist-match)" }
        });
        if (!Array.isArray(data?.results?.bindings)) throw Error("Invalid Wikidata response");
        if (!data.results.bindings.length) return { tags: [], reason: "unlinked" };
        const tags = data.results.bindings.map(row => row.genreLabel?.value)
          .filter(name => name && !/^Q[0-9]+$/.test(name))
          .map(name => ({ name, count: 1 }));
        return tags.length ? tags : { tags, reason: "untagged" };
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
    if (!response.ok) throw Object.assign(Error("Provider HTTP " + response.status), { status: response.status });
    return response.json();
  }

  function create(engine, storage, { now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), timeout = 15000 } = {}) {
    const pending = new Map();
    const queues = new Map();

    function schedule(provider, song) {
      const queue = provider.id.split("-")[0];
      const previous = queues.get(queue) || Promise.resolve();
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
      queues.set(queue, result.then(() => sleep(1100), () => sleep(1100)));
      return result;
    }

    function read(provider, song) {
      let identity;
      try {
        identity = provider.cacheKey ? provider.cacheKey(song) : [normalize(song.title), normalize(song.artists[0])];
      } catch { return Promise.resolve({ tags: [], failed: true }); }
      const key = "playlistmatch:v3:" + JSON.stringify([provider.id, identity]);
      if (pending.has(key)) return pending.get(key);
      try {
        const cached = JSON.parse(storage.getItem(key));
        if (cached?.expires > now() && Array.isArray(cached.tags)) return Promise.resolve({ tags: cached.tags, reason: cached.reason, cached: true });
      } catch { /* Storage may be disabled or corrupt. */ }

      const task = schedule(provider, song).then(response => {
        const rows = Array.isArray(response) ? response : response.tags;
        const reason = response.reason;
        const tags = rows.filter(row => typeof row?.name === "string" && Number.isFinite(Number(row.count)) && Number(row.count) > 0);
        const expires = now() + (tags.length ? 7 * day : day);
        try {
          storage.setItem(key, JSON.stringify({ tags, expires, reason }));
        } catch { /* A full cache still permits in-memory matching. */ }
        return { tags, cached: false, reason };
      }).catch(error => ({
        tags: [], failed: true,
        reason: error?.name === "AbortError" ? "timeout" : error?.status ? "HTTP " + error.status : "unavailable"
      })).finally(() => pending.delete(key));
      pending.set(key, task);
      return task;
    }

    async function lookup(song, providers) {
      if (!song?.uri && (!song?.title || !song.artists?.[0])) return { genres: [], failed: [], cached: [] };
      const results = await Promise.all(providers.map(provider => read(provider, song)));
      const tags = results.flatMap(({ tags }) => {
        const peak = tags.reduce((max, tag) => Math.max(max, Number(tag.count)), 0);
        return tags.map(tag => ({ name: tag.name, weight: Number(tag.count) / peak }));
      });
      const names = flag => providers.filter((_, index) => results[index][flag]).map(provider => provider.id);
      return {
        genres: Object.entries(engine.buildProfile(tags)).map(([name, weight]) => ({ name, weight })),
        ...(results.length === 1 && results[0].reason ? { reason: results[0].reason } : {}),
        failed: names("failed"), cached: names("cached")
      };
    }
    return { lookup };
  }

  return { create, wikidata, musicBrainz, fetchJson };
})();

if (typeof module !== "undefined" && module.exports) module.exports = PlaylistMatchMetadata;
