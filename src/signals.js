var PlaylistMatchSignals = (function (engine) {
  // Starting hypotheses only. A zero weight explicitly disables a signal.
  const weights = Object.freeze({ artist: 25, album: 15, genre: 25, similarArtists: 20, similarRecordings: 10, era: 5 });
  const local = Object.freeze({ artist: 25, album: 15, era: 5 });

  function overlap(a, b) {
    if (!a?.length || !b?.length) return null;
    return Number(a.some(value => b.includes(value)));
  }

  // Each comparison returns null for unknown, zero for an observed disagreement.
  const signals = {
    artist: { label: "Shared artist", compare: (a, b) => overlap(a.artistUris, b.artistUris) },
    album: { label: "Same album", compare: (a, b) => a.albumUri && b.albumUri ? Number(a.albumUri === b.albumUri) : null },
    era: { label: "Same decade", compare: (a, b) => a.year && b.year ? Number(Math.floor(a.year / 10) === Math.floor(b.year / 10)) : null },
    genre: { label: "Shared genres", compare: (a, b) => a.genres?.length && b.genres?.length ? engine.weightedJaccard(a.genres, b.genres) : null },
    similarArtists: { label: "Related artists", compare: (a, b) => overlap(a.similarArtistUris, b.artistUris) },
    similarRecordings: { label: "Related recordings", compare: (a, b, uri) => overlap(a.similarTrackUris, [uri]) }
  };

  function measure(song, playlists, profiles, definitions = signals) {
    const comparisons = [];
    const usable = Object.entries(definitions).filter(([id]) => {
      if (id === "genre") return !!song.genres?.length;
      if (id === "similarArtists") return !!song.similarArtistUris?.length;
      if (id === "similarRecordings") return !!song.similarTrackUris?.length;
      return true;
    });
    for (const playlist of playlists) {
      const rows = profiles.get(playlist.uri);
      if (!rows) continue;
      const present = rows.has(song.uri);
      const total = rows.size - Number(present);
      if (!total) continue;
      const details = usable.map(([id, definition]) => ({
        id, label: definition.label, compare: definition.compare, observed: 0, hits: 0, sum: 0
      }));
      for (const [uri, row] of rows) {
        if (uri === song.uri) continue;
        for (const part of details) {
          const value = part.compare(song, row, uri);
          if (!Number.isFinite(value)) continue;
          part.observed++;
          part.sum += value;
          if (value > 0) part.hits++;
        }
      }
      comparisons.push({ uri: playlist.uri, name: playlist.name, present, total, details });
    }
    return comparisons;
  }

  function rank(comparisons, config = weights) {
    const matches = [];
    for (const { details, ...playlist } of comparisons) {
      let available = 0, enabled = 0, similarity = 0, coverage = 0, support = 0;
      const evidence = [];
      for (const part of details) {
        const weight = config[part.id];
        if (!Number.isFinite(weight) || weight <= 0) continue;
        enabled += weight;
        if (!part.observed) continue;
        available += weight;
        coverage += weight * part.observed / playlist.total;
        const value = part.sum / part.observed;
        similarity += weight * value;
        // Multiple signals can describe the same supporting song.
        support = Math.max(support, part.hits);
        evidence.push({ id: part.id, label: part.label, value, observed: part.observed,
          hits: part.hits, contribution: weight * value });
      }
      if (!similarity) continue;
      similarity /= available;
      coverage /= enabled;
      for (const part of evidence) part.contribution /= available;
      const score = similarity * Math.sqrt(coverage) * support / (support + 2);
      const explanation = evidence.filter(part => part.hits).sort((a, b) => b.contribution - a.contribution)
        .map(part => part.label + " (" + part.hits + "/" + part.observed + ")").join(" · ");
      matches.push({ ...playlist, score, similarity, coverage, support, evidence, explanation });
    }
    return matches.sort((a, b) => b.score - a.score || b.support - a.support || a.uri.localeCompare(b.uri));
  }

  return { weights, local, signals, measure, rank };
})(typeof PlaylistMatchEngine !== "undefined" ? PlaylistMatchEngine : require("./engine"));

if (typeof module !== "undefined" && module.exports) module.exports = PlaylistMatchSignals;
