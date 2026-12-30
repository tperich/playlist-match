var PlaylistMatchLibrary = (function () {
  const React = Spicetify.React;
  const h = React.createElement;
  const label = song => [song.artists.join(", "), song.title].filter(Boolean).join(" \u2014 ");

  const metadata = PlaylistMatchMetadata.create(PlaylistMatchEngine, {
    getItem: key => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value)
  });

  function Tags({ song }) {
    const [busy, setBusy] = React.useState(false);
    const [message, setMessage] = React.useState("");

    async function inspect(kind) {
      setBusy(true);
      setMessage("Checking Wikidata...");
      try {
        const result = await metadata.lookup(song, [PlaylistMatchMetadata.wikidata(kind)]);
        const source = kind === "track" ? "Track" : "First artist";
        const prefix = source + (result.cached.length ? " (cached)" : "") + ": ";
        if (result.failed.length) {
          const detail = result.reason === "timeout" ? "Request timed out" :
            result.reason === "HTTP 429" ? "Wikidata rate limit reached" :
            "Lookup failed (" + (result.reason || "missing ID") + ")";
          setMessage(source + ": " + detail + ". Try again later.");
        } else {
          const missing = result.reason === "unlinked" ? "No Wikidata match for this Spotify ID." :
            "Wikidata matched this ID but listed no usable genres.";
          setMessage(prefix + (result.genres.map(tag => tag.name).join(", ") ||
            (kind === "track" && song.artistUri ? missing + " Try Check artist genres." : missing)));
        }
      } finally {
        setBusy(false);
      }
    }

    return h("div", null,
      h("p", null, "Each button sends only the selected Spotify ID to Wikidata on a cache miss. Artist genres describe the artist as a whole."),
      h("button", { className: "pm-button", disabled: busy, onClick: () => inspect("track") }, "Check track genres"),
      song.artistUri && h("button", { className: "pm-button", disabled: busy, onClick: () => inspect("artist") }, "Check artist genres"),
      h("p", { role: "status" }, message)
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
      h("h2", null, "Spotify library ", h("small", { className: "pm-muted" }, "v0.2.0")),
      h("p", null, "Read the current song and your playlists. Genre matching is available in the demo."),
      h("button", { className: "pm-button", disabled: loading, onClick: () => read() },
        playlists ? "Refresh library" : "Load library"),
      loading && h("p", { role: "status" }, state.playlist ? "Reading playlistâ€¦" : "Reading libraryâ€¦"),
      error && h("p", { role: "alert" }, error),
      "song" in state && h("p", null, song ? "At refresh: " + label(song) : "No Spotify song selected."),
      song && h(Tags, { key: song.uri, song }),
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
