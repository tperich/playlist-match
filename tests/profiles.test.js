const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../src/engine");
const metadata = require("../src/metadata");
const profiles = require("../src/profiles");

const song = { uri: "spotify:track:" + "A".repeat(22), artistUri: "spotify:artist:" + "B".repeat(22) };
const other = { ...song, uri: "spotify:track:" + "C".repeat(22) };
const rock = [{ name: "rock", weight: 1 }];
const track = { source: "track", genres: rock };
const jazz = { source: "artist", genres: [{ name: "jazz", weight: 1 }] };
const signal = new AbortController().signal;

test("ranks songs independently of titles, skipping the current song and missing data", () => {
  const lists = [{ uri: "a", name: "Road trip" }, { uri: "b", name: "Rock" }];
  const rows = new Map([[song.uri, track], ["1", track], ["2", jazz], ["3", { genres: [] }], ["4", { failed: true }]]);
  const saved = new Map([["a", rows], ["b", new Map([[song.uri, track], ["5", jazz]])]]);
  const results = engine.matchContents(rock, lists, saved, song.uri);
  assert.equal(results.length, 1);
  const [best] = results;
  assert.equal(best.name, "Road trip");
  assert.equal(best.present, true);
  assert.deepEqual(best.genres, [{ name: "rock", weight: 2 / 3 }, { name: "jazz", weight: 1 / 3 }]);
  assert.deepEqual([best.total, best.covered, best.tracks, best.artists, best.missing, best.failed], [4, 2, 1, 1, 1, 1]);
  assert.equal(engine.playlistProfile(rows, "new").covered, 3);
  assert.equal(engine.playlistProfile(new Map(), song.uri).genres.length, 0);
});

test("shares cached first artist across distinct songs and reuses track misses on repeat", async () => {
  const cache = new Map();
  const service = metadata.create(engine, { getItem: key => cache.get(key), setItem: (k,v) => cache.set(k,v) }, { sleep: async () => {} });
  let calls = 0;
  const fake = { lookup: (item, [provider]) => service.lookup(item, [{ ...provider, lookup: async () => {
    calls++;
    return provider.id === "wikidata-artist" ? [{ name: "rock", count: 1 }] : [];
  } }]) };
  const events = [];
  const read = () => profiles.analyze([song, song, other], fake, signal, info => events.push(info));
  const first = await read();
  assert.equal(first.size, 2);
  assert.equal(calls, 3);
  assert.equal(events[1].hits, 1);
  assert.deepEqual(await read(), first);
  assert.equal(events.at(-1).hits, 4);
  assert.equal(calls, 3);
});

test("cancel during track lookup prevents fallback and the next song", async () => {
  const job = new AbortController();
  let calls = 0;
  const fake = { lookup: async () => {
    calls++;
    job.abort();
    return { genres: [], cached: [], failed: [] };
  } };
  await assert.rejects(profiles.analyze([song, other], fake, job.signal, assert.fail), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("stop on a rate limit instead of queueing more lookups", async () => {
  const fake = { lookup: async () => ({ reason: "HTTP 429", genres: [], failed: ["wikidata-track"], cached: [] }) };
  await assert.rejects(profiles.analyze([song, other], fake, signal, assert.fail), /rate limit/);
});

test("unavailable track metadata and missing artist tags remain a failed lookup", async () => {
  const fake = { lookup: async (_, [provider]) => ({
    genres: [], cached: [], failed: provider.id.endsWith("track") ? [provider.id] : []
  }) };
  const rows = await profiles.analyze([song], fake, signal, () => {});
  assert.equal(engine.playlistProfile(rows).failed, 1);
});

test("stops a longer scan after three consecutive failed songs", async () => {
  const fake = { lookup: async () => ({ failed: ["wikidata-track"], genres: [], cached: [] }) };
  const tracks = [1,2,3,4].map(uri => ({ uri }));
  await assert.rejects(profiles.analyze(tracks, fake, signal, () => {}), /Three consecutive/);
});

test("splits one song's influence among its tags and rejects self-only matches", () => {
  const rows = new Map([["a", { source: "track", genres: [...rock, ...jazz.genres] }], ["b", track]]);
  assert.deepEqual(engine.playlistProfile(rows).genres.map(tag => tag.weight), [0.75, 0.25]);
  assert.deepEqual(engine.matchContents(rock, [{ uri: "a" }], new Map([["a", new Map([[song.uri, track]])]]), song.uri), []);
});

test("retains separate track and artist evidence for skipped songs", async () => {
  const fake = { lookup: async (_, [provider]) => ({
    genres: [], cached: [], failed: [],
    reason: provider.id === "wikidata-track" ? "unlinked" : "untagged"
  }) };
  const rows = await profiles.analyze([song, { ...other, artistUri: null }], fake, signal, () => {});
  assert.equal(rows.get(song.uri).trackReason, "unlinked");
  assert.equal(rows.get(song.uri).artistReason, "untagged");
  assert.equal(rows.get(other.uri).artistReason, undefined);
  assert.equal(engine.playlistProfile(rows).missing, 2);
});

test("a batch resolves shared tracks once while keeping membership separate", async () => {
  const choices = [{ uri: "left" }, { uri: "right" }];
  const spotify = { tracks: async uri => ({ tracks: uri === "left" ? [song, other, song] : [song] }) };
  const calls = [];
  const service = { lookup: async item => {
    calls.push(item.uri);
    return { genres: rock, failed: [], cached: [] };
  } };
  const events = [];
  const result = await profiles.analyzeSelection(choices, spotify, service, signal, info => events.push(info));
  assert.deepEqual(calls, [song.uri, other.uri]);
  assert.deepEqual([...result.get("left").keys()], [song.uri, other.uri]);
  assert.deepEqual([...result.get("right").keys()], [song.uri]);
  assert.equal(events.at(-1).total, 2);
  assert.deepEqual(events.map(event => event.active), [["left"], ["right"], ["left", "right"], ["left"], []]);
  assert.deepEqual(events.at(-2).complete, ["right"]);
  assert.deepEqual(events.at(-1).complete, ["left", "right"]);
});

test("a failed or canceled playlist read stops the batch before metadata leaves the client", async () => {
  const choices = [{ uri: "first" }, { uri: "second" }];
  const job = new AbortController();
  const service = { lookup: assert.fail };
  const spotify = { tracks: async uri => {
    if (uri === "second") throw Error("Read failed");
    return { tracks: [song] };
  } };
  const run = () => profiles.analyzeSelection(choices, spotify, service, job.signal, () => {});
  await assert.rejects(run(), /Read failed/);
  spotify.tracks = async () => {
    job.abort();
    return { tracks: [song] };
  };
  await assert.rejects(run(), { name: "AbortError" });
});

test("local analysis retains every artist credit without external genre evidence", async () => {
  const credits = [song.artistUri, "spotify:artist:" + "F".repeat(22)];
  const rows = await profiles.analyze([{ ...song, artistUris: credits }, other], null, signal, () => {});
  assert.deepEqual(rows.get(song.uri).artistUris, credits);
  const summary = engine.playlistProfile(rows);
  assert.equal(summary.local, 2);
  assert.equal(summary.missing, 0);
  assert.equal(summary.identified, 2);
});

test("reads all 101 lists despite a malformed page and never keeps fragments of a skipped list", async () => {
  const choices = Array.from({ length: 101 }, (_, i) => ({ uri: "playlist" + i, name: "List " + i }));
  const create = require("../src/spotify").create;
  const calls = [];
  const spotify = create({ Platform: { PlaylistAPI: { getContents: async (uri, { offset }) => {
    calls.push(uri);
    if (uri === "playlist55") return { offset: 0, items: [{ uri: "spotify:track:ONLYBAD", name: "bad" }], totalLength: 2 };
    return { offset: 0, items: [{ ...song, name: "example" }], totalLength: 1 };
  } } } });
  const skipped = [];
  const events = [];
  const result = await profiles.analyzeSelection(choices, spotify, null, signal, info => events.push(info), issue => skipped.push(issue));
  assert.equal(result.size, 100);
  assert.equal(result.has("playlist55"), false);
  assert.ok(result.has("playlist100"));
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].playlist.name, "List 55");
  assert.match(skipped[0].reason, /entry 2/);
  assert.equal(events.filter(e => e.reading !== undefined).at(-1).done, 100);
  assert.equal(events.at(-1).total, 1);
  assert.equal(calls.length, 104);
});
