var PlaylistMatchEvaluation = (function (scorer) {
  const hash = uri => {
    let value = 2166136261;
    for (const char of uri) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
    return value >>> 0;
  };

  function samples(profiles) {
    const songs = new Map();
    for (const [playlist, rows] of profiles) {
      for (const [uri, row] of rows) {
        if (!songs.has(uri)) songs.set(uri, { uri, row, memberships: new Set() });
        songs.get(uri).memberships.add(playlist);
      }
    }
    return [...songs.values()].sort((a, b) => hash(a.uri) - hash(b.uri) || a.uri.localeCompare(b.uri));
  }

  function metrics(results) {
    const n = results.length;
    const average = fn => n ? results.reduce((sum, sample) => sum + fn(sample), 0) / n : null;
    return {
      n, top1: average(s => Number(s.rank === 1)),
      top3: average(s => Number(s.rank > 0 && s.rank <= 3)),
      mrr: average(s => s.rank ? 1 / s.rank : 0),
      coverage: average(s => Number(s.predictions.length > 0))
    };
  }

  function prediction({ uri, memberships }, ranked) {
    const rank = ranked.findIndex(item => memberships.has(item.uri)) + 1;
    return { uri, memberships: [...memberships], predictions: ranked.slice(0, 3).map(item => item.uri), rank };
  }

  function evaluate(cases, weights) {
    return cases.map(sample => prediction(sample, scorer.rank(sample.comparisons, weights)));
  }

  // Fixed-weight leave-one-out: keep compact predictions, not every song/playlist comparison.
  async function fullScan(library, playlists, profiles, definitions, config, options) {
    const { signal, yieldTask, progress } = options;
    const settings = { local: scorer.local };
    if (definitions.genre) settings.combined = { ...scorer.local, genre: config.genre };
    for (const key of Object.keys(definitions)) settings[key] = { [key]: config[key] };
    const results = Object.fromEntries(Object.keys(settings).map(key => [key, []]));
    const shared = [], unseen = [], largest = [];
    let multi = 0, isolated = 0;
    for (const [i, song] of library.entries()) {
      if (i % 8 === 0) {
        progress(i, library.length);
        await yieldTask();
      }
      signal?.throwIfAborted();
      const comparisons = scorer.measure({ ...song.row, uri: song.uri }, playlists, profiles, definitions);
      for (const [key, weights] of Object.entries(settings)) {
        results[key].push(prediction(song, scorer.rank(comparisons, weights)));
      }
      const sample = results.local.at(-1);
      if (song.memberships.size > 1) multi++;
      if (![...song.memberships].some(id => profiles.get(id).size > 1)) isolated++;
      if (song.row.artistUris?.length) (results.artist?.at(-1)?.predictions.length ? shared : unseen).push(sample);
      // Compare against a simple popularity heuristic using only remaining entries.
      largest.push(prediction(song, comparisons.sort((a,b) => b.total - a.total || a.uri.localeCompare(b.uri))));
    }
    const scores = Object.fromEntries(Object.entries(results).map(([name, values]) => [name, metrics(values)]));
    scores["largest playlists"] = metrics(largest);
    if (shared.length) scores["shared artist"] = metrics(shared);
    if (unseen.length) scores["new artist"] = metrics(unseen);
    progress(library.length, library.length);
    return { full: true, playlistCount: playlists.length, scores, tuning: 0, tuningUris: [],
      samples: results.local, multi, isolated, first: results.local.filter(s => s.rank === 1).length,
      three: results.local.filter(s => s.rank > 0 && s.rank <= 3).length,
      abstained: results.local.filter(s => !s.predictions.length).length };
  }

  // Only use tuning memberships when selecting weights. Ties keep the initial setting.
  function tune(cases, initial) {
    let best = initial;
    let peak = metrics(evaluate(cases, best)).mrr;
    for (const artist of [0.5, 1, 2]) {
      for (const album of [0.5, 1, 2]) {
        for (const era of [0, 1, 2]) {
          const candidate = { ...initial, artist: initial.artist * artist,
            album: initial.album * album, era: initial.era * era };
          const score = metrics(evaluate(cases, candidate)).mrr;
          if (score > peak) { best = candidate; peak = score; }
        }
      }
    }
    return best;
  }

  async function run(profiles, { full = false, limit = 150, yieldTask = () => new Promise(resolve => setTimeout(resolve, 0)),
      signal, progress = () => {}, config = scorer.weights } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 2) throw Error("Choose at least two evaluation songs.");
    if (profiles.size < 2) throw Error("Analyze at least two playlists to evaluate recommendations.");
    const playlists = Array.from(profiles.keys(), uri => ({ uri }));
    const library = samples(profiles);
    const chosen = full ? library : library.slice(0, limit);
    if (chosen.length < 2) throw Error("At least two distinct songs are needed.");
    const tuning = [], heldOut = [];
    const enabled = Object.keys(config).filter(key => config[key] > 0 && scorer.signals[key]);
    const fields = { artist: row => row.artistUris?.length, album: row => row.albumUri, era: row => row.year,
      genre: row => row.genres?.length, similarArtists: row => row.similarArtistUris?.length,
      similarRecordings: row => row.similarTrackUris?.length };
    const coverage = {};
    for (const [key, has] of Object.entries(fields)) coverage[key] = library.filter(s => has(s.row)).length;
    coverage.spotify = library.filter(s => s.row.artistUris?.length || s.row.albumUri || s.row.year).length;
    coverage.wikidata = library.filter(s => s.row.genreProvider === "wikidata" && s.row.genres?.length).length;
    const providers = Object.create(null);
    for (const { row } of library) {
      const seen = new Set();
      for (const record of row.provenance || []) {
        if (!record?.provider || seen.has(record.provider)) continue;
        seen.add(record.provider);
        const key = record.provider;
        const stats = providers[key] ??= { attempts: 0, hits: 0, misses: 0, errors: 0 };
        stats.attempts++;
        if (record.status === "hit") stats.hits++;
        else if (record.status === "error") stats.errors++;
        else stats.misses++;
      }
    }
    const definitions = Object.fromEntries(enabled.filter(id => coverage[id]).map(id => [id, scorer.signals[id]]));
    if (full) {
      const result = await fullScan(library, playlists, profiles, definitions, config, { signal, yieldTask, progress });
      return { ...result, total: library.length, coverage, providers };
    }
    // Never expose test memberships to the tuning pass, even as playlist context.
    const testIds = new Set(chosen.filter((_, index) => index % 3 !== 0).map(item => item.uri));
    const training = new Map();
    for (const [uri, rows] of profiles) {
      training.set(uri, new Map([...rows].filter(([id]) => !testIds.has(id))));
    }
    for (const [index, sample] of chosen.entries()) {
      if (index % 4 === 0) {
        progress(index, chosen.length);
        await yieldTask();
      }
      signal?.throwIfAborted();
      // Query features are independent of membership. measure removes this URI from every candidate.
      const context = testIds.has(sample.uri) ? profiles : training;
      const comparisons = scorer.measure({ ...sample.row, uri: sample.uri }, playlists, context, definitions);
      const group = index % 3 === 0 ? tuning : heldOut;
      group.push({ uri: sample.uri, memberships: sample.memberships, comparisons });
    }
    const local = Object.fromEntries(Object.keys(scorer.local).map(id => [id, config[id] ?? 0]));
    const tuned = tune(tuning, local);
    const combined = Object.fromEntries(Object.keys(definitions).map(key => [key, config[key]]));
    const variants = { local, tuned, combined };
    if (coverage.wikidata) variants["without Wikidata"] = { ...combined, genre: 0 };
    for (const key of Object.keys(definitions)) {
      variants[key] = { [key]: config[key] };
      variants["without " + key] = { ...combined, [key]: 0 };
    }
    const scores = {};
    for (const [name, weights] of Object.entries(variants)) {
      signal?.throwIfAborted();
      scores[name] = metrics(evaluate(heldOut, weights));
      await yieldTask();
    }
    progress(chosen.length, chosen.length);
    return { total: library.length, coverage, providers, tuning: tuning.length, tuned, scores,
      samples: evaluate(heldOut, local), tuningUris: tuning.map(item => item.uri) };
  }
  return { run, metrics };
})(typeof PlaylistMatchSignals !== "undefined" ? PlaylistMatchSignals : require("./signals"));

if (typeof module !== "undefined" && module.exports) module.exports = PlaylistMatchEvaluation;
