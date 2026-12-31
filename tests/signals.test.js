const test = require("node:test");
const assert = require("node:assert/strict");
const scorer = require("../src/signals");
const evaluation = require("../src/evaluation");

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
  const matches = scorer.rank(scorer.measure(song, lists, profiles), { artist: 1 });
  assert.deepEqual(matches.map(item => item.name), ["mix", "focused", "sparse"]);
  assert.equal(matches[0].support, 2);
  assert.equal(matches[0].similarity, 2 / 3);
  assert.equal(matches[0].present, true);
  assert.equal(matches[2].evidence[0].observed, 1);
  assert.equal(matches[2].coverage, 1 / 3);
  assert.deepEqual(scorer.rank(scorer.measure({ uri: "x", artistUris: [] }, lists, profiles)), []);
});

test("excludes a song from every playlist and renormalizes missing album and year", () => {
  const query = { uri: "q", artistUris: ["A"], albumUri: "X", year: 1994 };
  const profiles = new Map([["a", new Map([["q", query], ["r", { artistUris: ["A"] }]])],
    ["b", new Map([["q", query]])]]);
  const [match] = scorer.rank(scorer.measure(query, [{ uri: "a" }, { uri: "b" }], profiles), scorer.local);
  assert.equal(match.total, 1);
  assert.equal(match.similarity, 1);
  assert.equal(match.coverage, 25 / 45);
  assert.ok(match.score < 0.3);
  assert.equal(match.evidence.length, 1);
  assert.equal(match.evidence[0].contribution, 1);
});

test("observed disagreement differs from absent data and signal weights are configurable", () => {
  const query = { uri: "q", artistUris: ["A"], albumUri: "X", year: 1993 };
  const profiles = new Map([["a", new Map([["other", { artistUris: ["B"], albumUri: "X", year: 1998 }]])]]);
  const data = scorer.measure(query, [{ uri: "a" }], profiles);
  const [match] = scorer.rank(data, scorer.local);
  assert.equal(match.similarity, 20 / 45);
  assert.equal(match.coverage, 1);
  assert.equal(match.evidence[0].value, 0);
  assert.equal(scorer.rank(data, { artist: 1 }).length, 0);
  assert.equal(scorer.rank(data, { album: 1 })[0].similarity, 1);
  assert.equal(scorer.rank(data, { era: 1 })[0].similarity, 1);
  assert.equal(scorer.rank(data, { album: 0 }).length, 0);
});

test("held-out queries are distinct, multi-label, reproducible, and never match their own URI", async () => {
  const shared = { artistUris: ["A"], albumUri: "X", genres: [] };
  const profiles = new Map([["a", new Map()], ["b", new Map()]]);
  for (let i = 0; i < 12; i++) {
    profiles.get("a").set("song" + i, shared);
    profiles.get("b").set("song" + i, shared);
  }
  const run = () => evaluation.run(profiles, { yieldTask: async () => {} });
  const result = await run();
  assert.deepEqual(result, await run());
  assert.equal(result.total, 12);
  assert.equal(result.tuning, 4);
  assert.equal(result.scores.local.n, 8);
  assert.equal(result.scores.local.top1, 1);
  assert.equal(result.scores.local.top3, 1);
  assert.equal(result.scores.local.mrr, 1);
  assert.equal(result.scores.local.coverage, 1);
  assert.equal(result.coverage.album, 12);
  assert.equal(result.coverage.wikidata, 0);
  for (const sample of result.samples) {
    assert.deepEqual(sample.memberships, ["a", "b"]);
    assert.ok(!result.tuningUris.includes(sample.uri));
  }
  const sparse = new Map([["a", new Map([["one", shared]])], ["b", new Map([["two", shared]])]]);
  const misses = await evaluation.run(sparse, { yieldTask: async () => {} });
  assert.equal(misses.scores.local.top1, 0);
  assert.equal(misses.scores.local.coverage, 1);
  assert.equal(misses.scores.local.mrr, 0);
  assert.equal(misses.scores.local.top3, 0);
});

test("offline evaluation counts abstentions and isolates extra signals", async () => {
  const playlists = new Map([["a", new Map()], ["b", new Map()]]);
  for (let index = 0; index < 10; index++) {
    playlists.get(index % 2 ? "a" : "b").set("id" + index, { artistUris: ["only" + index],
      genreProvider: "wikidata", genres: [{ name: index % 2 ? "rock" : "jazz", weight: 1 }] });
  }
  const report = await evaluation.run(playlists, { yieldTask: async () => {} });
  assert.equal(report.scores.local.coverage, 0);
  assert.equal(report.scores.combined.top1, 1);
  assert.equal(report.scores["without genre"].top1, 0);
  assert.equal(report.coverage.wikidata, 10);
  assert.equal(report.scores.local.mrr, 0);
  await assert.rejects(evaluation.run(new Map()), /two playlists/);
});

test("reports independent provider outcomes while genre comparisons have no effect offline", async () => {
  const row = { artistUris: ["A"], genres: [], provenance: [
    { provider: "wikidata-track", status: "miss" }, { provider: "wikidata-artist", status: "error" }
  ] };
  const data = new Map([["one", new Map([["a", row], ["b", row]])], ["two", new Map([["c", row]])]]);
  const report = await evaluation.run(data, { yieldTask: async () => {} });
  assert.equal(report.providers["wikidata-track"].misses, 3);
  assert.equal(report.providers["wikidata-artist"].errors, 3);
  assert.deepEqual(report.scores.local, report.scores.combined);
});

test("optional artist and recording neighbors can be evaluated without a network provider", () => {
  const profiles = new Map([["p", new Map([["a", { artistUris: ["x"] }], ["b", { artistUris: ["y"] }]])]]);
  const compared = scorer.measure({ uri: "q", similarArtistUris: ["x"], similarTrackUris: ["b"] }, [{ uri: "p" }], profiles);
  const [match] = scorer.rank(compared, { similarArtists: 20, similarRecordings: 10 });
  assert.equal(match.similarity, 0.5);
  assert.equal(match.evidence.length, 2);
  assert.ok(Math.abs(match.evidence.reduce((acc, part) => acc + part.contribution, 0) - match.similarity) < 1e-9);
});

test("a held-out query cannot recommend a playlist that only contained that song", async () => {
  const isolated = new Map(["one", "two", "three"].map(uri => [uri, new Map([[uri, { artistUris: ["only-" + uri] }]])]));
  const result = await evaluation.run(isolated, { yieldTask: async () => {} });
  assert.equal(result.scores.local.coverage, 0);
  assert.ok(result.samples.every(sample => sample.predictions.length === 0));
  const job = new AbortController();
  job.abort();
  await assert.rejects(evaluation.run(isolated, { signal: job.signal }), { name: "AbortError" });
});

test("full evaluation holds out all unique songs with fixed weights, including abstentions and overlapping memberships", async () => {
  const rows = new Map(Array.from({ length: 152 }, (_, i) => [String(i), { artistUris: ["common"] }]));
  const profiles = new Map([["a", rows], ["b", new Map([["0", rows.get("0")], ["lone", { artistUris: ["new"] }]])]]);
  const result = await evaluation.run(profiles, { full: true, yieldTask: async () => {} });
  assert.equal(result.total, 153);
  assert.equal(result.scores.local.n, 153);
  assert.equal(result.samples.length, 153);
  assert.equal(result.multi, 1);
  assert.equal(result.first, 152);
  assert.equal(result.three, 152);
  assert.equal(result.abstained, 1);
  assert.equal(result.tuning, 0);
  assert.equal(result.tuned, undefined);
  assert.equal(result.scores["new artist"].n, 1);
  assert.deepEqual(result.samples.find(s => s.uri === "0").predictions, ["a"]);
  assert.equal(result.scores.local.mrr, 152 / 153);
});

test("full library separates no evidence, shared credits, album-only hits and singleton targets", async () => {
  const data = new Map([
    ["big", new Map([["a", { artistUris: ["A"], albumUri: "album" }],
      ["b", { artistUris: ["A"] }], ["c", { artistUris: ["C"], albumUri: "album" }]])],
    ["small", new Map([["d", { artistUris: ["D"] }]])]
  ]);
  const report = await evaluation.run(data, { full: true, yieldTask: async () => {} });
  assert.equal(report.scores.local.n, 4);
  assert.equal(report.scores.local.top1, .75);
  assert.equal(report.scores["shared artist"].n, 2);
  assert.equal(report.scores["new artist"].top1, .5);
  assert.equal(report.scores["largest playlists"].top1, .75);
  assert.equal(report.scores["largest playlists"].coverage, 1);
  assert.equal(report.isolated, 1);
  assert.equal(report.abstained, 1);
  const controller = new AbortController();
  await assert.rejects(evaluation.run(data, { full: true, signal: controller.signal,
    yieldTask: async () => controller.abort() }), { name: "AbortError" });
});
