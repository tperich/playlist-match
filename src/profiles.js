var PlaylistMatchProfiles = (function (providers) {
  async function evidenceFor(song, metadata, signal) {
    const track = await metadata.lookup(song, [providers.wikidata("track")]);
    signal?.throwIfAborted();
    if (track.genres.length || !song.artistUri || track.reason === "HTTP 429") {
      return { ...track, source: "track" };
    }
    const artist = await metadata.lookup(song, [providers.wikidata("artist")]);
    signal?.throwIfAborted();
    if (!artist.genres.length && track.failed.length && !artist.failed.length) return { ...track, source: "track" };
    return { ...artist, provenance: [...(track.provenance || []), ...(artist.provenance || [])], trackReason: track.reason, source: "artist", cached: [...track.cached, ...artist.cached] };
  }

  async function analyze(tracks, metadata, signal, progress) {
    const rows = new Map();
    const unique = new Map(tracks.map(track => [track.uri, track]));
    let hits = 0;
    let failures = 0;
    for (const song of unique.values()) {
      signal.throwIfAborted();
      const artistUris = song.artistUris || (song.artistUri ? [song.artistUri] : []);
      const local = { artistUris, albumUri: song.albumUri, year: song.year, provider: "spotify" };
      if (!metadata) {
        rows.set(song.uri, { ...local, genres: [], source: "local", failed: false });
        progress({ done: rows.size, total: unique.size, hits });
        continue;
      }
      const result = await evidenceFor(song, metadata, signal);
      if (result.reason === "HTTP 429") throw Error("Wikidata rate limit reached. Retry later to reuse cached results.");
      failures = result.failed.length ? failures + 1 : 0;
      if (failures >= 3 && rows.size + 1 < unique.size) {
        throw Error("Three consecutive lookups failed. Check your connection and retry to reuse cached results.");
      }
      hits += result.cached.length;
      const row = { ...local, genreProvider: "wikidata", provenance: result.provenance?.map(({ provider, status, reason }) => ({ provider, status, reason })), genres: result.genres, source: result.source, failed: !!result.failed.length };
      if (!result.genres.length) {
        row.song = song;
        row.trackReason = result.source === "track" ? result.reason : result.trackReason;
        row.artistReason = result.source === "artist" ? result.reason : undefined;
      }
      rows.set(song.uri, row);
      progress({ done: rows.size, total: unique.size, hits });
    }
    return rows;
  }

  async function analyzeSelection(playlists, spotify, metadata, signal, progress, onSkip) {
    const members = new Map();
    const distinct = new Map();
    const owners = new Map();
    for (const [index, playlist] of playlists.entries()) {
      signal.throwIfAborted();
      progress({ active: [playlist.uri], reading: playlist.name, done: index, total: playlists.length });
      let tracks;
      try {
        ({ tracks } = await spotify.tracks(playlist.uri, signal));
      } catch (error) {
        signal.throwIfAborted();
        if (!onSkip || error.code !== "PLAYLIST_PAGE") {
          throw Error("Could not read " + playlist.name + ": " + error.message, { cause: error });
        }
        onSkip({ playlist, reason: error.message });
        continue;
      }
      signal.throwIfAborted();
      const ids = new Set();
      for (const song of tracks) {
        if (ids.has(song.uri)) continue;
        ids.add(song.uri);
        if (!owners.has(song.uri)) owners.set(song.uri, []);
        owners.get(song.uri).push(playlist.uri);
        distinct.set(song.uri, song);
      }
      members.set(playlist.uri, ids);
    }
    // One lookup per song across the batch, with independent membership for each profile.
    const songs = [...distinct.values()];
    const remaining = new Map(Array.from(members, ([uri, ids]) => [uri, ids.size]));
    function report(info) {
      const next = songs[info.done];
      const active = next ? owners.get(next.uri) : [];
      const complete = [...remaining.keys()].filter(uri => remaining.get(uri) === 0);
      progress({ ...info, active, complete });
    }
    report({ done: 0, total: songs.length, hits: 0 });
    const rows = await analyze(songs, metadata, signal, info => {
      for (const uri of owners.get(songs[info.done - 1].uri)) {
        remaining.set(uri, remaining.get(uri) - 1);
      }
      report(info);
    });
    signal.throwIfAborted();
    const profiles = new Map();
    for (const [uri, ids] of members) {
      profiles.set(uri, new Map(Array.from(ids, id => [id, rows.get(id)])));
    }
    return profiles;
  }

  return { evidenceFor, analyze, analyzeSelection };
})(typeof PlaylistMatchMetadata !== "undefined" ? PlaylistMatchMetadata : require("./metadata"));

if (typeof module !== "undefined" && module.exports) module.exports = PlaylistMatchProfiles;
