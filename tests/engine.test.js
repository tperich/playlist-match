const test = require("node:test");
const assert = require("node:assert/strict");
const Engine = require("../src/engine.js");

test("normalizes known genre aliases", () => {
  assert.equal(Engine.normalizeTag("stoner metal"), "stoner rock");
  assert.equal(Engine.normalizeTag("Psych Rock"), "psychedelic rock");
});

test("ranks a genre-compatible playlist above an unrelated one", () => {
  const playlists = [
    { id: "electronic", genres: ["synthwave", "darkwave"] },
    { id: "rock", genres: ["doom metal", "stoner rock", "psychedelic rock"] }
  ];
  const ranked = Engine.rankPlaylists(["doom metal", "stoner rock"], playlists);
  assert.equal(ranked[0].id, "rock");
  assert.ok(ranked[0].score > ranked[1].score);
});

test("returns zero for empty profiles", () => {
  assert.equal(Engine.weightedJaccard([], []), 0);
});

test("matches whole genre phrases and aliases in playlist names only", () => {
  const genres = [{ name: "stoner rock", weight: 1 }, { name: "doom metal", weight: 1 }];
  const lists = ["Stoner Metal", "Doom Metal + Stoner Rock", "Doomed", "Favorites", "Stoner-Rock 2026"];
  const matches = Engine.matchNames(genres, lists.map(name => ({ name })));
  assert.deepEqual(matches.map(item => item.name), [lists[1], lists[0], lists[4]]);
  assert.equal(matches[0].score, 1);
  assert.deepEqual(Engine.matchNames([], lists.map(name => ({ name }))), []);
});

test("artist overlap ranks distinct songs before density and excludes self, duplicates and missing IDs", () => {
  const song = { uri: "query", artistUris: ["main", "guest"] };
  const row = (...artistUris) => ({ artistUris, genres: [] });
  const lists = ["mix", "focused", "alone", "unrelated", "sparse"].map(uri => ({ uri, name: uri }));
  const profiles = new Map([
    ["mix", new Map([["query", row("main")], ["a", row("main", "guest")], ["b", row("guest")], ["c", row("other")]])],
    ["focused", new Map([["d", row("guest")]])],
    ["alone", new Map([["query", row("main")]])],
    ["unrelated", new Map([["e", row("other")]])],
    ["sparse", new Map([["f", row("main")], ["g", row()], ["h", { genres: [], failed: true }]])]
  ]);
  const matches = Engine.matchArtists(song, lists, profiles);
  assert.deepEqual(matches.map(item => item.name), ["mix", "focused", "sparse"]);
  assert.equal(matches[0].count, 2);
  assert.equal(matches[0].score, 2 / 3);
  assert.equal(matches[0].present, true);
  assert.equal(matches[2].identified, 1);
  assert.equal(matches[2].score, 1 / 3);
  assert.deepEqual(Engine.matchArtists({ uri: "x", artistUris: [] }, lists, profiles), []);
});
