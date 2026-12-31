const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

// Keep a simulated IndexedDB across app mounts and complete transactions asynchronously.
function database() {
  const data = new Map();
  let databaseFull = false;
  const db = {
    close() {},
    transaction(storeName, mode) {
      if (mode === "readwrite" && databaseFull) throw Error("Quota exceeded");
      const tx = { objectStore: () => ({
        get: key => ({ result: structuredClone(data.get(key)) }),
        put: (value, key) => data.set(key, structuredClone(value)),
        delete: key => data.delete(key)
      }) };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    }
  };
  return { contents: () => structuredClone(data), setFull(value) { databaseFull = value; }, open() {
    const request = { result: db };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
}

function loadApp(client, fetch, localStorage, indexedDB) {
  const context = vm.createContext({
    Spicetify: client, AbortController, URLSearchParams, setTimeout, clearTimeout,
    window: {}, fetch, localStorage, indexedDB, Map
  });
  if (process.env.PLAYLISTMATCH_BUNDLE) {
    const bundle = fs.readFileSync(process.env.PLAYLISTMATCH_BUNDLE, "utf8");
    vm.runInContext(bundle, context);
    const [, modules] = context.rspackChunk.pop();
    const exports = {};
    modules["spicetify-routes-playlistmatch"]({}, exports, {
      r() {}, d(target, getters) { Object.defineProperty(target, "default", { get: getters.default }); }
    });
    return exports.default;
  }
  const files = ["index.js", ...require("../manifest.json").subfiles];
  const source = files.map(file => fs.readFileSync(path.join(__dirname, "..", file), "utf8"));
  vm.runInContext(source.join("\n"), context);
  return context.render;
}

test("library UI handles paused playback, nested paging, empty lists and refresh", async () => {
  const song = { uri: "spotify:track:AAAAAAAAAAAAAAAAAAAAAA", name: "Example", artists: [{ name: "Artist", uri: "spotify:artist:BBBBBBBBBBBBBBBBBBBBBB" }] };
  const list = { uri: "spotify:playlist:A", name: "Doom Metal", trackCount: 1, isOwnedBySelf: true };
  const empty = { ...list, uri: "spotify:playlist:B", name: "Empty", trackCount: 0 };
  const rows = Array.from({ length: 51 }, () => song);
  rows.push(null, { ...song, uri: "spotify:track:DDDDDDDDDDDDDDDDDDDDDD" });
  const offsets = [];
  let changed;
  const Player = {
    addEventListener(event, listener) { assert.equal(event, "songchange"); changed = listener; },
    data: { item: song, isPaused: true } };
  let destination;
  const Platform = {
    LocalStorageAPI: { namespace: "account-A" },
    History: { push(path) { destination = path; } },
    RootlistAPI: { getContents: async () => ({ items: [{ type: "folder", items: [list, empty] }] }) },
    PlaylistAPI: { getContents: async (uri, { offset, limit }) => {
      offsets.push(offset);
      const items = uri === list.uri ? rows : [];
      return { offset: 0, totalLength: items.length, items: items.slice(offset, offset + limit) };
    } }
  };

  // Render function components with separate hook slots. No Spotify or browser needed.
  const slots = new Map();
  let active;
  const React = {
    Component: class {},
    useRef(value) { return React.useState({ current: value })[0]; },
    useEffect(callback) {
      const index = active.index++;
      if (!(index in active.values)) active.values[index] = callback();
    },
    useState(initial) {
      const slot = active;
      const index = slot.index++;
      if (!(index in slot.values)) slot.values[index] = initial;
      return [slot.values[index], value => { slot.values[index] = typeof value === "function" ? value(slot.values[index]) : value; }];
    },
    createElement(type, props, ...children) {
      return { type, props, children };
    }
  };
  const cache = new Map();
  const localStorage = { getItem: key => cache.get(key), setItem: (key, value) => cache.set(key, value) };
  const requests = [];
  const fetch = async (url, options) => {
    assert.match(options.headers["Api-User-Agent"], /PlaylistMatch/);
    requests.push(new URL(url));
    if (requests.length === 2) return { ok: true, json: async () => ({ results: { bindings: [] } }) };
    return { ok: true, json: async () => ({ results: { bindings: [{ genreLabel: { value: "doom" } }] } }) };
  };
  const db = database();
  let render;
  async function restart() {
    slots.clear();
    render = loadApp({ React, Platform, Player }, fetch, localStorage, db);
    screen();
    await new Promise(resolve => setImmediate(resolve));
  }
  function screen() {
    const nodes = [];
    function visit(node) {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node) return;
      if (typeof node.type === "function") {
        if (!slots.has(node.type)) slots.set(node.type, []);
        active = { values: slots.get(node.type), index: 0 };
        return visit(node.type(node.props));
      }
      nodes.push(node);
      node.children?.forEach(visit);
    }
    visit(render());
    return nodes;
  }
  await restart();
  assert.ok(screen().includes("Artist \u2014 Example"));
  assert.ok(screen().includes("Find a playlist"));
  assert.ok(!screen().some(node => node.type === "details" && node.props?.open));
  const choose = uri => screen().find(node => node.props?.["aria-label"] === "Preview " +
    (uri === list.uri ? list.name : empty.name)).props.onClick();
  const toggle = uri => screen().find(node => node.props?.value === uri).props.onChange();
  assert.ok(screen().includes("1 song"));
  assert.ok(screen().includes("0 songs"));
  const all = () => screen().find(node => node.props?.type === "checkbox" && !node.props.value).props;
  const filter = query => screen().find(node => node.props?.type === "search").props.onChange({ target: { value: query } });
  filter("Doom");
  all().onChange();
  assert.ok(all().checked);
  filter("");
  assert.ok(screen().find(node => node.props?.value === empty.uri).props.checked);
  toggle(list.uri);
  assert.ok(!all().checked);
  all().onChange();
  all().onChange();
  assert.ok(screen().includes("0 selected across all filters"));
  await choose(list.uri);
  assert.deepEqual(offsets, [0, 50]);
  assert.ok(screen().includes("53 songs"));
  assert.ok(screen().includes("2 unique Spotify songs from 53 entries"));
  await choose(empty.uri);
  assert.ok(screen().includes("Empty playlist"));
  assert.equal(requests.length, 0);
  assert.ok(screen().includes("v0.8.2"));
  assert.ok(!screen().some(node => node.props?.type === "password"));
  const lookup = () => screen().find(node => node.children?.includes("Find a playlist")).props.onClick();
  await lookup();
  assert.ok(screen().includes("Track: doom metal"));
  await lookup();
  assert.ok(screen().includes("Track (cached): doom metal"));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].hostname, "query.wikidata.org");
  assert.ok(!requests[0].searchParams.get("query").includes(song.name));
  assert.ok(!JSON.stringify([...cache]).includes(song.name));
  assert.ok(screen().includes("1. Doom Metal"));
  assert.ok(screen().includes("100%"));
  const meters = screen().filter(node => node.props?.className === "pm-meter");
  assert.equal(meters.length, 1);
  assert.equal(meters[0].children[0].props.style.width, "100%");
  screen().find(node => node.children?.includes("Open playlist")).props.onClick();
  assert.equal(destination, "/playlist/A");
  Player.data.item = { ...song, uri: "spotify:track:CCCCCCCCCCCCCCCCCCCCCC" };
  changed();
  assert.equal(requests.length, 1);
  await lookup();
  assert.equal(requests.length, 3);
  assert.match(requests[1].searchParams.get("query"), /P2207/);
  assert.match(requests[2].searchParams.get("query"), /P1902/);
  assert.ok(screen().includes("Artist (artist): doom metal"));
  await choose(list.uri);
  assert.equal(requests.length, 3);
  const analyze = () => screen().find(node => node.children?.includes("Analyze playlist")).props.onClick();
  toggle(list.uri);
  toggle("genres");
  const pending = analyze();
  assert.ok(screen().some(node => node.props?.["aria-label"] === "Reading " + list.name));
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(screen().some(node => node.props?.["aria-label"] === "Analyzing " + list.name));
  await pending;
  assert.ok(!screen().some(node => node.props?.className === "pm-spinner"));
  assert.equal(requests.length, 4);
  assert.ok(screen().includes("Matching songs in 1 analyzed playlist"));
  await lookup();
  assert.ok(screen().some(value => typeof value === "string" && value.includes("Shared artist (2/2)")));
  Player.data.item = { ...song, uri: "spotify:track:GGGGGGGGGGGGGGGGGGGGGG", artists: [{ name: "Different", uri: "spotify:artist:FFFFFFFFFFFFFFFFFFFFFF" }] };
  changed();
  await lookup();
  assert.ok(screen().includes("Shared genres (2/2)"));
  assert.equal(requests.length, 5);
  toggle(empty.uri);
  toggle("genres");
  rows.splice(0, rows.length, song);
  await screen().find(node => node.children?.includes("Analyze 2 playlists")).props.onClick();
  assert.ok(screen().includes("Matching songs in 2 analyzed playlists"));
  assert.ok(screen().includes("1 of 1 songs with Spotify artist IDs."));
  assert.ok(screen().includes("0 of 0 songs with Spotify artist IDs."));
  assert.equal(requests.length, 5);
  Player.data.item = { ...song, uri: "spotify:track:EEEEEEEEEEEEEEEEEEEEEE" };
  changed();
  await lookup();
  assert.ok(screen().includes("Shared artist (1/1)"));
  assert.equal(requests.length, 5);
  const evaluate = () => screen().find(node => node.children?.includes("Run local evaluation")).props.onClick();
  await evaluate();
  assert.ok(screen().some(node => node.children?.includes("At least two distinct songs are needed.")));
  rows.push({ ...song, uri: "spotify:track:HHHHHHHHHHHHHHHHHHHHHH" });
  await screen().find(node => node.children?.includes("Analyze 2 playlists")).props.onClick();
  await evaluate();
  assert.ok(screen().includes("2 unique songs · 1 tuning · 1 test"));
  assert.ok(screen().some(node => node.children?.includes("Local test results by song")));
  assert.equal(requests.length, 5);
  await screen().find(node => node.children?.includes("Evaluate full library")).props.onClick();
  assert.ok(screen().includes("Full library · Fixed weights"));
  assert.ok(screen().includes("2 unique songs · 0 tuning · 2 test"));
  const beforeTest = db.contents();
  await screen().find(node => node.children?.includes("Test fresh Spotify data")).props.onClick();
  assert.ok(screen().includes("Fresh Spotify data"));
  assert.ok(screen().includes("Matching songs in 2 analyzed playlists"));
  assert.equal(requests.length, 5);
  assert.deepEqual(db.contents(), beforeTest);
  rows.pop();
  await screen().find(node => node.children?.includes("Analyze 2 playlists")).props.onClick();
  const originalRead = Platform.PlaylistAPI.getContents;
  const originalSnapshot = db.contents();
  Platform.PlaylistAPI.getContents = async (uri, options) => uri === empty.uri
    ? { offset: 0, items: [song], totalLength: 2 }
    : originalRead(uri, options);
  const retryBatch = () => screen().find(node => node.children?.includes("Analyze 2 playlists")).props.onClick();
  await retryBatch();
  assert.deepEqual(db.contents(), originalSnapshot);
  assert.ok(screen().includes("1 of 2 playlists ready. Your previous comparison is unchanged."));
  assert.ok(screen().some(node => typeof node === "string" && node.startsWith(empty.name + " ") && node.includes("entry 2")));
  screen().find(node => node.children?.includes("Discard this run")).props.onClick();
  assert.deepEqual(db.contents(), originalSnapshot);
  await retryBatch();
  await screen().find(node => node.children?.includes("Use completed playlists only")).props.onClick();
  assert.ok(screen().includes("Matching songs in 1 analyzed playlist"));
  await restart();
  assert.ok(!all().checked);
  assert.ok(screen().includes("Matching songs in 1 analyzed playlist"));
  Platform.PlaylistAPI.getContents = originalRead;
  toggle(empty.uri);
  await retryBatch();
  const reads = offsets.length;
  await restart();
  assert.ok(screen().includes("Matching songs in 2 analyzed playlists"));
  assert.ok(all().checked);
  assert.equal(offsets.length, reads);
  await lookup();
  assert.ok(screen().includes("Shared artist (1/1)"));
  assert.equal(requests.length, 5);
  toggle(empty.uri);
  const canceled = analyze();
  screen().find(node => node.children?.includes("Cancel analysis")).props.onClick();
  await canceled;
  await restart();
  assert.ok(all().checked);
  db.setFull(true);
  toggle(empty.uri);
  await analyze();
  assert.ok(screen().includes("Matching songs in 1 analyzed playlist"));
  assert.ok(screen().some(node => typeof node === "string" && node.startsWith("Could not save this comparison")));
  db.setFull(false);
  await restart();
  assert.ok(all().checked);
  Platform.LocalStorageAPI.namespace = "account-B";
  await restart();
  assert.ok(!all().checked);
  assert.ok(!screen().includes("Matching songs in 2 analyzed playlists"));
  Platform.LocalStorageAPI.namespace = "account-A";
  await restart();
  assert.ok(all().checked);
  await screen().find(node => node.children?.includes("Clear profiles and match names")).props.onClick();
  await restart();
  assert.ok(!all().checked);
  assert.ok(!screen().includes("Matching songs in 2 analyzed playlists"));
  Player.data = null;
  changed();
  assert.ok(screen().includes("Play a song in Spotify to find a playlist."));
  assert.ok(!screen().includes("Find a playlist"));
});
