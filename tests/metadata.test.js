const test = require("node:test");
const assert = require("node:assert/strict");
const metadata = require("../src/metadata");
const engine = require("../src/engine");
const song = { title: "One & Two", artists: ["Example"] };

function setup(options = {}) {
  const entries = new Map();
  const storage = { getItem: key => entries.get(key), setItem: (key, value) => entries.set(key, value) };
  return { entries, ...metadata.create(engine, storage, { sleep: async () => {}, ...options }) };
}

test("deduplicates concurrent requests and persists normalized results without the key", async () => {
  let calls = 0;
  const provider = metadata.lastFm("private-key", async url => {
    calls++;
    assert.equal(new URL(url).searchParams.get("track"), song.title);
    return { toptags: { tag: [{ name: "doom", count: "80" }, { name: "rock", count: 40 }] } };
  });
  let clock = 0;
  const service = setup({ now: () => clock });
  const read = () => service.lookup(song, [provider]);
  const [first, second] = await Promise.all([read(), read()]);
  assert.deepEqual(first, second);
  assert.deepEqual(first.genres, [{ name: "doom metal", weight: 1 }, { name: "rock", weight: 0.5 }]);
  assert.deepEqual((await read()).cached, ["lastfm"]);
  assert.equal(calls, 1);
  assert.equal(JSON.stringify([...service.entries]).includes("private-key"), false);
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
  const fm = metadata.lastFm("key", async () => ({ toptags: { tag: [
    { name: "rock", count: 30 }, { name: "doom metal", count: 10 }
  ] } }));
  const result = await setup().lookup(song, [mb, fm]);
  assert.deepEqual(result.genres, [{ name: "doom metal", weight: 1 }, { name: "rock", weight: 1 }]);
});

test("queues subsequent requests after errors and caches empty results", async () => {
  const events = [];
  const service = setup({ sleep: async ms => events.push(ms) });
  const provider = metadata.lastFm("key", async () => {
    events.push("read");
    return events.length === 1 ? { error: 29 } : { toptags: { tag: [] } };
  });
  const read = () => service.lookup(song, [provider]);
  assert.deepEqual((await read()).failed, ["lastfm"]);
  assert.deepEqual((await read()).genres, []);
  assert.deepEqual((await read()).cached, ["lastfm"]);
  assert.deepEqual(events, ["read", 1100, "read", 1100]);
});

test("aborts a stalled request and preserves other provider results", async () => {
  const slow = metadata.lastFm("key", (_, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason));
  }));
  const good = { id: "fixture", lookup: async () => [{ name: "rock", count: 1 }] };
  const result = await setup({ timeout: 10 }).lookup(song, [slow, good]);
  assert.deepEqual(result.failed, ["lastfm"]);
  assert.deepEqual(result.genres, [{ name: "rock", weight: 1 }]);
});

test("skips missing artist without contacting a provider", async () => {
  const result = await setup().lookup({ title: "Unknown", artists: [] }, [{ lookup: assert.fail }]);
  assert.deepEqual(result, { genres: [], failed: [], cached: [] });
});
