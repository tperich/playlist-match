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
