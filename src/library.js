var PlaylistMatchLibrary = (function () {
  const React = Spicetify.React;
  const h = React.createElement;
  const label = song => [song.artists.join(", "), song.title].filter(Boolean).join(" — ");

  const metadata = PlaylistMatchMetadata.create(PlaylistMatchEngine, {
    getItem: key => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value)
  });

  function Tags({ song }) {
    const [key, setKey] = React.useState("");
    const [busy, setBusy] = React.useState(false);
    const [result, setResult] = React.useState(null);

    async function inspect() {
      setBusy(true);
      try {
        const provider = PlaylistMatchMetadata.lastFm(key.trim(), PlaylistMatchMetadata.fetchJson);
        setResult(await metadata.lookup(song, [provider]));
      } finally {
        setBusy(false);
      }
    }

    return h("details", null,
      h("summary", null, "Check Last.fm tags"),
      h("p", null, "On a cache miss, send the song title and first artist to Last.fm. Tags are cached locally for 7 days. The key stays in memory while this panel is mounted."),
      h("input", {
        type: "password", autoComplete: "off", className: "pm-select",
        placeholder: "Last.fm API key", "aria-label": "Last.fm API key",
        value: key, disabled: busy, onChange: event => setKey(event.target.value)
      }),
      h("button", { className: "pm-button", disabled: busy || !key.trim(), onClick: inspect },
        busy ? "Looking up tags..." : "Look up tags"),
      result && h("p", { role: "status" }, result.failed.length
        ? "Last.fm lookup failed. Check your API key and connection."
        : (result.cached.length ? "Cached: " : "Last.fm: ") +
          (result.genres.map(tag => tag.name).join(", ") || "No tags found."))
    );
  }

  return function Library() {
    const [state, set] = React.useState({});
    React.useEffect(() => () => state.request?.abort(), [state.request]);

    async function read(playlist) {
      const request = new AbortController();
      const next = playlist ? { ...state, playlist, contents: null } : {};
      set({ ...next, request, loading: true, error: null });
      try {
        const spotify = PlaylistMatchSpotify.create(Spicetify);
        if (playlist) {
          next.contents = await spotify.tracks(playlist.uri, request.signal);
        } else {
          next.song = spotify.currentTrack();
          next.playlists = await spotify.playlists();
        }
        if (!request.signal.aborted) set({ ...next, loading: false, error: null, request: null });
      } catch (error) {
        if (!request.signal.aborted) set({ ...next, loading: false, error: error.message || "Library read failed.", request: null });
      }
    }

    const { song, playlists, contents, loading, error } = state;
    return h("section", { className: "pm-panel" },
      h("h2", null, "Spotify library"),
      h("p", null, "Read the current song and your playlists. Genre matching is available in the demo."),
      h("button", { className: "pm-button", disabled: loading, onClick: () => read() },
        playlists ? "Refresh library" : "Load library"),
      loading && h("p", { role: "status" }, state.playlist ? "Reading playlist…" : "Reading library…"),
      error && h("p", { role: "alert" }, error),
      "song" in state && h("p", null, song ? "At refresh: " + label(song) : "No Spotify song selected."),
      song && song.artists.length > 0 && h(Tags, { key: song.uri, song }),
      playlists && h("p", null, playlists.length ? playlists.length + " owned or editable playlists" : "No owned or editable playlists found."),
      playlists?.length > 0 && h("select", {
        className: "pm-select", "aria-label": "Inspect playlist", disabled: loading,
        value: state.playlist?.uri || "",
        onChange: event => read(playlists.find(p => p.uri === event.target.value))
      }, h("option", { value: "", disabled: true }, "Choose a playlist to inspect"),
        playlists.map(p => h("option", { key: p.uri, value: p.uri }, p.name))),
      contents && h("div", null,
        h("p", null, contents.total ? contents.tracks.length + " unique Spotify songs from " + contents.total + " entries" : "Empty playlist"),
        contents.tracks.slice(0, 10).map(song => h("p", { key: song.uri }, label(song))),
        contents.tracks.length > 10 && h("small", null, "Showing the first 10 songs.")
      )
    );
  };
})();
