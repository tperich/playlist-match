const test = require("node:test");
const assert = require("node:assert/strict");
const { create } = require("../src/spotify");
const song = { uri: "spotify:track:A", name: "Song", artists: [{ name: "Artist", uri: "spotify:artist:A" }] };
const uri = "spotify:playlist:A";

test("snapshots the player and ignores non-song playback", () => {
  const Player = { data: null };
  const adapter = create({ Player });
  assert.equal(adapter.currentTrack(), null);
  Player.data = { item: song };
  assert.deepEqual(adapter.currentTrack(), { uri: song.uri, title: "Song", artistUri: "spotify:artist:A", artistUris: ["spotify:artist:A"], artists: ["Artist"] });
  Player.data.item = { uri: "spotify:episode:B", name: "Podcast" };
  assert.equal(adapter.currentTrack(), null);
});

test("walks folders, deduplicates and excludes read-only playlists", async () => {
  const owned = { uri, name: "Home", isOwnedBySelf: true };
  const root = { items: [owned, { type: "folder", items: [
    owned, { uri: "spotify:playlist:B", name: "Shared", canAdd: true },
    { uri: "spotify:playlist:C", name: "Followed" }, null
  ] }] };
  const adapter = create({ Platform: { RootlistAPI: { getContents: async () => root } } });
  assert.deepEqual(await adapter.playlists(), [{ uri, name: "Home" }, { uri: "spotify:playlist:B", name: "Shared" }]);
});

function reader(getContents) {
  return create({ Platform: { PlaylistAPI: { getContents } } });
}

test("uses raw offsets across short pages with duplicates and unavailable rows", async () => {
  const rows = [song, null, song, { uri: "spotify:local:x" }, { ...song, uri: "spotify:track:B" }];
  const offsets = [];
  const adapter = reader(async (playlist, { offset, limit }) => {
    assert.equal(playlist, uri);
    assert.equal(limit, 50);
    offsets.push(offset);
    return { offset, totalLength: rows.length, items: rows.slice(offset, offset + 2) };
  });
  const result = await adapter.tracks(uri);
  assert.deepEqual(offsets, [0, 2, 4]);
  assert.equal(result.total, 5);
  assert.deepEqual(result.tracks.map(item => item.uri), [song.uri, "spotify:track:B"]);
});

test("distinguishes empty playlists from stalled or repeated pages", async () => {
  const page = { offset: 0, totalLength: 0, items: [] };
  const adapter = reader(async () => page);
  assert.deepEqual(await adapter.tracks(uri), { tracks: [], total: 0 });
  page.totalLength = 2;
  await assert.rejects(adapter.tracks(uri), /incomplete/);
  page.items = [song];
  await assert.rejects(adapter.tracks(uri), /Unexpected/);
});

test("reports missing APIs and propagates failed reads", async () => {
  await assert.rejects(create({}).playlists(), /RootlistAPI/);
  await assert.rejects(reader(async () => { throw Error("offline"); }).tracks(uri), /offline/);
});

test("reads playlist size with a single small Spotify page and rejects unknown totals", async () => {
  const adapter = reader(async (id, options) => {
    assert.equal(id, uri);
    assert.deepEqual(options, { offset: 0, limit: 1 });
    return { totalLength: 314 };
  });
  assert.equal(await adapter.playlistSize(uri), 314);
  await assert.rejects(reader(async () => ({ totalLength: -1 })).playlistSize(uri), /playlist size/);
});

test("keeps all distinct Spotify artist IDs and skips missing or invalid identities", () => {
  const second = { name: "Guest", uri: "spotify:artist:B" };
  const Player = { data: { item: { ...song, artists: [...song.artists, second, second, { name: "Guest" }, null] } } };
  assert.deepEqual(create({ Player }).currentTrack().artistUris, ["spotify:artist:A", "spotify:artist:B"]);
});

test("reads album URI and release year only when provided and valid", () => {
  const Player = { data: { item: { ...song, album: { uri: "spotify:album:ABC", releaseDate: "1994-10-02" } } } };
  const adapter = create({ Player });
  assert.equal(adapter.currentTrack().year, 1994);
  assert.equal(adapter.currentTrack().albumUri, "spotify:album:ABC");
  Player.data.item.album = { uri: "unavailable", year: 0 };
  assert.equal(adapter.currentTrack().year, undefined);
  assert.equal(adapter.currentTrack().albumUri, undefined);
});

test("accepts zero or missing offsets with distinct page rows on playlists over 100 entries", async () => {
  const songs = Array.from({ length: 103 }, (_, n) => ({ ...song, uid: "row" + n, uri: "spotify:track:T" + n }));
  for (const reported of [0, undefined, "0"]) {
    const offsets = [];
    const result = await reader(async (_, { offset, limit }) => {
      offsets.push(offset);
      return { offset: reported, totalLength: "103", items: songs.slice(offset, offset + limit) };
    }).tracks(uri);
    assert.deepEqual(offsets, [0, 50, 100]);
    assert.equal(result.total, 103);
    assert.deepEqual(result.tracks.map(row => row.uri), songs.map(row => row.uri));
  }
});

test("allows repeated song URIs on distinct Spotify rows but rejects an ignored offset", async () => {
  const adapter = reader(async (_, { offset }) => ({
    offset: 0, totalLength: 2, items: [{ ...song, uid: String(offset) }]
  }));
  assert.equal((await adapter.tracks(uri)).tracks.length, 1);
  let calls = 0;
  await assert.rejects(reader(async () => {
    calls++;
    return { totalLength: 101, items: [song] };
  }).tracks(uri), { code: "PLAYLIST_PAGE", message: /entry 2: .*repeated/ });
  assert.equal(calls, 4);
});

test("restarts once after edits and never splices old and new playlist snapshots", async () => {
  const offsets = [];
  const readerWithEdit = reader(async (_, { offset }) => {
    offsets.push(offset);
    if (offsets.length === 1) return { offset, totalLength: 2, items: [song] };
    if (offset === 1) return { offset, totalLength: 1, items: [] };
    return { offset, totalLength: 1, items: [{ ...song, uri: "spotify:track:NEW" }] };
  });
  const result = await readerWithEdit.tracks(uri);
  assert.deepEqual(offsets, [0, 1, 0]);
  assert.deepEqual(result.tracks.map(row => row.uri), ["spotify:track:NEW"]);
});

test("rejects malformed totals, mismatched positions and stalled reads with a safe location", async () => {
  for (const bad of [{ offset: 7 }, { totalLength: -1 }, { totalLength: false }, { items: null }, { totalLength: 0 }]) {
    const adapter = reader(async () => ({ offset: 0, totalLength: 1, items: [song], ...bad }));
    await assert.rejects(adapter.tracks(uri), { code: "PLAYLIST_PAGE", message: /entry 1/ });
  }
});
