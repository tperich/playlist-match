// Pure matching engine. No Spotify, network, browser or LLM dependencies.
var PlaylistMatchEngine = (function () {
  const ALIASES = {
    "stoner": "stoner rock",
    "stoner metal": "stoner rock",
    "doom": "doom metal",
    "psychedelia": "psychedelic rock",
    "psych rock": "psychedelic rock",
    "heavy psych": "psychedelic rock",
    "hardrock": "hard rock",
    "metal": "heavy metal",
    "alt rock": "alternative rock",
    "alternative": "alternative rock",
    "prog": "progressive rock",
    "prog rock": "progressive rock"
  };

  const PARENTS = {
    "stoner rock": ["hard rock", "rock"],
    "doom metal": ["heavy metal", "metal", "rock"],
    "psychedelic rock": ["rock"],
    "hard rock": ["rock"],
    "heavy metal": ["metal", "rock"],
    "blues rock": ["rock", "blues"],
    "progressive rock": ["rock"],
    "alternative rock": ["rock"]
  };

  function normalizeTag(value) {
    const tag = String(value || "").trim().toLowerCase()
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ");
    return ALIASES[tag] || tag;
  }

  function buildProfile(tags) {
    const weights = Object.create(null);
    for (const item of tags || []) {
      const raw = typeof item === "string" ? { name: item, weight: 1 } : item;
      const name = normalizeTag(raw.name);
      if (!name) continue;
      const weight = Math.max(0, Number(raw.weight ?? 1));
      weights[name] = Math.max(weights[name] || 0, Math.min(1, weight));
    }
    return weights;
  }

  function expandProfile(profile, parentWeight = 0.35) {
    const expanded = { ...profile };
    for (const [genre, weight] of Object.entries(profile)) {
      for (const parent of PARENTS[genre] || []) {
        expanded[parent] = Math.max(expanded[parent] || 0, weight * parentWeight);
      }
    }
    return expanded;
  }

  function weightedJaccard(left, right) {
    const a = expandProfile(buildProfile(left));
    const b = expandProfile(buildProfile(right));
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    let intersection = 0;
    let union = 0;
    for (const key of keys) {
      intersection += Math.min(a[key] || 0, b[key] || 0);
      union += Math.max(a[key] || 0, b[key] || 0);
    }
    return union === 0 ? 0 : intersection / union;
  }

  function explainMatch(songTags, playlistTags) {
    const song = buildProfile(songTags);
    const playlist = buildProfile(playlistTags);
    const shared = Object.keys(song)
      .filter((tag) => playlist[tag])
      .sort((a, b) => Math.min(song[b], playlist[b]) - Math.min(song[a], playlist[a]));
    return shared.length
      ? "Shared genres: " + shared.slice(0, 3).join(", ")
      : "Related styles through broader genre families";
  }

  function rankPlaylists(songTags, playlists, options = {}) {
    const minScore = options.minScore ?? 0;
    return (playlists || [])
      .map((playlist) => ({
        ...playlist,
        score: weightedJaccard(songTags, playlist.genres),
        explanation: explainMatch(songTags, playlist.genres)
      }))
      .filter((playlist) => playlist.score >= minScore)
      .sort((a, b) => b.score - a.score);
  }

  function matchNames(genres, playlists) {
    const tokens = value => String(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const names = new Set(genres.map(tag => tag.name));
    const terms = [...names].filter(name => tokens(name)).map(name => [tokens(name), name]);
    for (const [alias, genre] of Object.entries(ALIASES)) {
      if (names.has(genre)) terms.push([alias, genre]);
    }
    const candidates = playlists.map(playlist => {
      const title = " " + tokens(playlist.name) + " ";
      const matched = terms.filter(([term]) => title.includes(" " + term + " ")).map(([, genre]) => genre);
      return { ...playlist, genres: [...new Set(matched)] };
    });
    return rankPlaylists(genres, candidates).filter(item => item.score > 0);
  }

  function playlistProfile(rows, excludeUri) {
    const totals = new Map();
    const stats = { identified: 0, local: 0, legacy: 0, tracks: 0, artists: 0, missing: 0, failed: 0, present: rows.has(excludeUri) };
    let mass = 0;
    for (const [uri, row] of rows) {
      if (uri === excludeUri) continue;
      if (!row.artistUris) stats.legacy++;
      if (row.artistUris?.length) stats.identified++;
      if (row.source === "local") { stats.local++; continue; }
      if (row.failed) { stats.failed++; continue; }
      const tags = Object.entries(buildProfile(row.genres)).filter(([, weight]) => weight > 0);
      if (!tags.length) { stats.missing++; continue; }
      const artist = row.source === "artist";
      if (artist) stats.artists++;
      else stats.tracks++;
      const confidence = artist ? 0.5 : 1;
      const sum = tags.reduce((total, [, weight]) => total + weight, 0);
      for (const [name, weight] of tags) {
        totals.set(name, (totals.get(name) || 0) + confidence * weight / sum);
      }
      mass += confidence;
    }
    const genres = Array.from(totals, ([name, total]) => ({ name, weight: total / mass }));
    return { ...stats, genres, covered: stats.tracks + stats.artists, total: rows.size - Number(stats.present) };
  }

  function matchArtists(song, playlists, profiles) {
    const artists = new Set(song.artistUris || (song.artistUri ? [song.artistUri] : []));
    const matches = [];
    for (const playlist of playlists) {
      const rows = profiles.get(playlist.uri);
      if (!rows) continue;
      const present = rows.has(song.uri);
      let count = 0;
      let identified = 0;
      for (const [uri, row] of rows) {
        if (uri === song.uri || !row.artistUris?.length) continue;
        identified++;
        if (row.artistUris.some(id => artists.has(id))) count++;
      }
      if (!count) continue;
      const total = rows.size - Number(present);
      matches.push({
        ...playlist, present, total, identified, count, score: count / total,
        explanation: count + (count === 1 ? " other song shares" : " other songs share") +
          " an artist with this track."
      });
    }
    // Prefer repeated evidence, then the more focused playlist for equal counts.
    return matches.sort((a, b) => b.count - a.count || b.score - a.score);
  }

  function matchContents(tags, playlists, profiles, excludeUri) {
    const candidates = playlists.filter(item => profiles.has(item.uri)).map(item => ({
      ...item, ...playlistProfile(profiles.get(item.uri), excludeUri)
    }));
    return rankPlaylists(tags, candidates).filter(item => item.score > 0);
  }

  return { normalizeTag, buildProfile, weightedJaccard, rankPlaylists, matchNames, playlistProfile, matchArtists, matchContents };
})();

if (typeof module !== "undefined" && module.exports) module.exports = PlaylistMatchEngine;