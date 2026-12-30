const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function loadApp(client, fetch, localStorage) {
  const context = vm.createContext({
    Spicetify: client, AbortController, URLSearchParams, setTimeout, clearTimeout,
    window: {}, fetch, localStorage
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
    History: { push(path) { destination = path; } },
    RootlistAPI: { getContents: async () => ({ items: [{ type: "folder", items: [list, empty] }] }) },
    PlaylistAPI: { getContents: async (uri, { offset, limit }) => {
      offsets.push(offset);
      const items = uri === list.uri ? rows : [];
      return { offset, totalLength: items.length, items: items.slice(offset, offset + limit) };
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
  const render = loadApp({ React, Platform, Player }, fetch, localStorage);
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
  screen();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(screen().includes("Artist \u2014 Example"));
  assert.ok(screen().includes("Find a playlist"));
  assert.ok(!screen().some(node => node.type === "details" && node.props?.open));
  const choose = uri => screen().find(node => node.props?.["aria-label"] === "Preview " +
    (uri === list.uri ? list.name : empty.name)).props.onClick();
  const toggle = uri => screen().find(node => node.props?.value === uri).props.onChange();
  assert.ok(screen().includes("1 song"));
  assert.ok(screen().includes("0 songs"));
  await choose(list.uri);
  assert.deepEqual(offsets, [0, 50]);
  assert.ok(screen().includes("53 songs"));
  assert.ok(screen().includes("2 unique Spotify songs from 53 entries"));
  await choose(empty.uri);
  assert.ok(screen().includes("Empty playlist"));
  assert.equal(requests.length, 0);
  assert.ok(screen().includes("v0.5.0"));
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
  const pending = analyze();
  assert.ok(screen().some(node => node.props?.["aria-label"] === "Reading " + list.name));
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(screen().some(node => node.props?.["aria-label"] === "Analyzing " + list.name));
  await pending;
  assert.ok(!screen().some(node => node.props?.className === "pm-spinner"));
  assert.equal(requests.length, 4);
  assert.ok(screen().includes("Matching songs in 1 analyzed playlist"));
  await lookup();
  assert.ok(screen().includes("Genre similarity based on songs"));
  assert.ok(screen().includes("2 of 2 songs with genres (2 track, 0 artist fallback) \u00b7 Limited evidence"));
  assert.equal(requests.length, 4);
  toggle(empty.uri);
  rows.splice(0, rows.length, song);
  await screen().find(node => node.children?.includes("Analyze 2 playlists")).props.onClick();
  assert.ok(screen().includes("Matching songs in 2 analyzed playlists"));
  assert.ok(screen().includes("1 of 1 songs with genres, 0 missing, 0 failed."));
  assert.ok(screen().includes("0 of 0 songs with genres, 0 missing, 0 failed."));
  assert.equal(requests.length, 4);
  Player.data = null;
  changed();
  assert.ok(screen().includes("Play a song in Spotify to find a playlist."));
  assert.ok(!screen().includes("Find a playlist"));
});
