const test = require("node:test");
const assert = require("node:assert/strict");
const storage = require("../src/storage");

test("restore retains only eligible profiles and supports empty playlists and missing evidence", () => {
  const missing = { genres: [], song: { title: "Example", artists: ["Artist"] }, trackReason: "unlinked" };
  const snapshot = { version: 1, savedAt: 123, profiles: new Map([
    ["gone", new Map()], ["empty", new Map()], ["valid", new Map([["a", missing]])],
    ["corrupt", new Map([["bad", { genres: [null] }]])]
  ]) };
  const restored = storage.restore(structuredClone(snapshot), [{ uri: "empty" }, { uri: "valid" }, { uri: "corrupt" }]);
  assert.deepEqual([...restored.profiles.keys()], ["empty", "valid"]);
  assert.equal(restored.savedAt, 123);
  assert.deepEqual(restored.profiles.get("valid").get("a"), missing);
  assert.equal(storage.restore({ ...snapshot, version: 2 }, [{ uri: "empty" }]).profiles.size, 0);
});

test("never falls back to a shared profile when the account namespace is missing", async () => {
  await assert.rejects(storage.save(null, new Map()), /account unavailable/);
  await assert.rejects(storage.load(null, []), /account unavailable/);
  await assert.rejects(storage.clear(null), /account unavailable/);
});
