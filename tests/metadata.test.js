const test = require("node:test");
const assert = require("node:assert/strict");
const metadata = require("../src/metadata");
const engine = require("../src/engine");
const song = { uri: "spotify:track:AAAAAAAAAAAAAAAAAAAAAA", title: "One & Two", artists: ["Example"] };

function setup(options = {}) {
  const entries = new Map();
  const storage = { getItem: key => entries.get(key), setItem: (key, value) => entries.set(key, value) };
  return { entries, ...metadata.create(engine, storage, { sleep: async () => {}, ...options }) };
}

test("deduplicates concurrent requests and persists normalized results without the title", async () => {
  let calls = 0;
  const provider = metadata.wikidata("track", async url => {
    calls++;
    const query = new URL(url).searchParams.get("query");
    assert.match(query, /P2207 "A{22}"/);
    assert.match(query, /OPTIONAL \{ \?item wdt:P136 \?genre \. \} SERVICE wikibase:label/);
    return { results: { bindings: [{ genreLabel: { value: "doom" } }, { genreLabel: { value: "rock" } }] } };
  });
  let clock = 0;
  const service = setup({ now: () => clock });
  const read = () => service.lookup(song, [provider]);
  const [first, second] = await Promise.all([read(), read()]);
  assert.deepEqual(first, second);
  assert.deepEqual(first.genres, [{ name: "doom metal", weight: 1 }, { name: "rock", weight: 1 }]);
  assert.deepEqual((await read()).cached, ["wikidata-track"]);
  assert.equal(calls, 1);
  assert.equal(JSON.stringify([...service.entries]).includes("One & Two"), false);
  clock += 8 * 86400000;
  await read();
  assert.equal(calls, 2);
});

test("selects exact recording and merges aliases by maximum relative weight", async () => {
  const mb = metadata.musicBrainz(async (url, options) => {
    assert.match(options.headers["User-Agent"], /PlaylistMatch/);
    assert.match(new URL(url).searchParams.get("query"), /artistname:"Example"/);
    const credit = [{ artist: { name: "Example" } }];
    return { recordings: [
      { title: "Other", "artist-credit": credit, tags: [{ name: "pop", count: 4 }] },
      { title: song.title, "artist-credit": credit, tags: [{ name: "doom", count: 2 }] }
    ] };
  });
  const other = { id: "fixture", lookup: async () => [
    { name: "rock", count: 30 }, { name: "doom metal", count: 10 }
  ] };
  const result = await setup().lookup(song, [mb, other]);
  assert.deepEqual(result.genres, [{ name: "doom metal", weight: 1 }, { name: "rock", weight: 1 }]);
});

test("queues subsequent requests after errors and caches empty results", async () => {
  const events = [];
  const service = setup({ sleep: async ms => events.push(ms) });
  const provider = metadata.wikidata("track", async () => {
    events.push("read");
    return events.length === 1 ? { error: "busy" } : { results: { bindings: [] } };
  });
  const read = () => service.lookup(song, [provider]);
  assert.deepEqual((await read()).failed, ["wikidata-track"]);
  assert.deepEqual((await read()).genres, []);
  assert.deepEqual((await read()).cached, ["wikidata-track"]);
  assert.deepEqual(events, ["read", 1100, "read", 1100]);
});

test("aborts a stalled request and preserves other provider results", async () => {
  const slow = metadata.wikidata("track", (_, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason));
  }));
  const good = { id: "fixture", lookup: async () => [{ name: "rock", count: 1 }] };
  const result = await setup({ timeout: 10 }).lookup(song, [slow, good]);
  assert.deepEqual(result.failed, ["wikidata-track"]);
  assert.deepEqual(result.genres, [{ name: "rock", weight: 1 }]);
});

test("skips missing artist without contacting a provider", async () => {
  const result = await setup().lookup({ title: "Unknown", artists: [] }, [{ lookup: assert.fail }]);
  assert.deepEqual(result, { genres: [], failed: [], cached: [] });
});

test("artist evidence uses a separate ID and rejects unsafe queries before dispatch", async () => {
  const service = setup();
  const provider = metadata.wikidata("artist", async url => {
    assert.match(new URL(url).searchParams.get("query"), /P1902 "B{22}"/);
    return { results: { bindings: [{ genreLabel: { value: "rock" } }] } };
  });
  const invalid = await service.lookup({ ...song, artistUri: 'spotify:artist:bad"' }, [provider]);
  assert.deepEqual(invalid.failed, ["wikidata-artist"]);
  const valid = await service.lookup({ ...song, artistUri: "spotify:artist:" + "B".repeat(22) }, [provider]);
  assert.deepEqual(valid.genres, [{ name: "rock", weight: 1 }]);
});

test("distinguishes missing IDs, missing genres and retryable failures", async () => {
  for (const [bindings, reason] of [[[], "unlinked"], [[{ item: { value: "Q1" } }], "untagged"]]) {
    const service = setup();
    const provider = metadata.wikidata("track", async () => ({ results: { bindings } }));
    assert.equal((await service.lookup(song, [provider])).reason, reason);
    const hit = await service.lookup(song, [provider]);
    assert.equal(hit.reason, reason);
    assert.deepEqual(hit.cached, ["wikidata-track"]);
  }
  const service = setup();
  const provider = metadata.wikidata("track", async () => { throw Object.assign(Error(), { status: 429 }); });
  assert.equal((await service.lookup(song, [provider])).reason, "HTTP 429");
  assert.equal(service.entries.size, 0);
});

test("batches uncached IDs, preserves order, records provenance and isolates malformed batches", async () => {
  const service = setup();
  const calls = [];
  const batch = { id: "sample-tags", cacheKey: track => track.uri, batchSize: 2, lookupBatch: async songs => {
    calls.push(songs.length);
    return songs.map(item => [{ name: item.title, count: 1 }]);
  } };
  const items = ["rock", "jazz", "soul"].map(title => ({ title, uri: title }));
  const result = await service.lookupMany([...items, items[0]], [batch]);
  assert.deepEqual(calls, [2, 1]);
  assert.deepEqual(result.map(row => row.genres[0].name), ["rock", "jazz", "soul", "rock"]);
  assert.equal(result[0].provenance[0].status, "hit");
  assert.ok((await service.lookup(items[0], [batch])).provenance[0].cached);
  const broken = { ...batch, id: "empty-batch", lookupBatch: async () => [] };
  const partial = await service.lookup(items[0], [broken, batch]);
  assert.equal(partial.provenance[0].status, "error");
  assert.equal(partial.genres[0].name, "rock");
});
