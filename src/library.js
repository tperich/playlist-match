var PlaylistMatchLibrary = (function () {
  const React = Spicetify.React;
  const h = React.createElement;
  const label = song => [song.artists.join(", "), song.title].filter(Boolean).join(" \u2014 ");

  const metadata = PlaylistMatchMetadata.create(PlaylistMatchEngine, {
    getItem: key => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value)
  });

  function Finder({ song, playlists }) {
    const [busy, setBusy] = React.useState(false);
    const [result, setResult] = React.useState(null);

    async function find() {
      setBusy(true);
      setResult(null);
      try {
        const track = await metadata.lookup(song, [PlaylistMatchMetadata.wikidata("track")]);
        if (track.reason === "HTTP 429") {
          setResult({ message: "Wikidata rate limit reached. Try again later." });
          return;
        }
        const fallback = !track.genres.length && song.artistUri;
        const evidence = fallback
          ? await metadata.lookup(song, [PlaylistMatchMetadata.wikidata("artist")])
          : track;
        const source = fallback ? song.artists[0] + " (artist)" : "Track";
        const matches = PlaylistMatchEngine.matchNames(evidence.genres, playlists);
        const message = evidence.failed.length ? "Lookup failed: " + evidence.reason + ". Try again later." :
          !evidence.genres.length ? "No genre data available for this song." :
          !matches.length ? "No playlist names match these genres." : "";
        setResult({ source, evidence, matches, message });
      } finally {
        setBusy(false);
      }
    }

    return h("div", null,
      result?.evidence?.genres.length > 0 && h("p", { className: "pm-evidence" },
        result.source + (result.evidence.cached.length ? " (cached)" : "") + ": " +
        result.evidence.genres.map(tag => tag.name).join(" \u00b7 ")),
      h("button", { className: "pm-button pm-find", disabled: busy, onClick: find },
        busy ? "Finding a playlist..." : "Find a playlist"),
      h("p", { className: "pm-muted pm-disclosure" },
        "Wikidata receives the track ID on a cache miss, then the first artist ID if needed."),
      h("div", { role: "status" }, result?.message),
      result?.matches?.length > 0 && h("section", { className: "pm-matches" },
        h("h3", null, "Best matches"),
        h("p", { className: "pm-muted" }, "Genre similarity based on playlist names"),
        result.matches.slice(0, 5).map((item, index) =>
          h("article", { key: item.uri, className: "pm-match" },
            h("h4", null, (index + 1) + ". " + item.name,
              h("span", { className: "pm-similarity" }, Math.round(item.score * 100) + "%")),
            h("div", { className: "pm-meter", "aria-hidden": true },
              h("span", { style: { width: Math.round(item.score * 100) + "%" } })),
            h("p", null, item.explanation),
            h("button", {
              className: "pm-open",
              onClick: () => PlaylistMatchSpotify.create(Spicetify).openPlaylist(item.uri)
            }, "Open playlist")
          ))
      )
    );
  }

  return function Library() {
    const [state, set] = React.useState({ loading: true });
    const [song, setSong] = React.useState(null);
    const current = React.useRef(null);
    React.useEffect(() => {
      read();
      const stop = PlaylistMatchSpotify.create(Spicetify).watchTrack(setSong);
      return () => {
        current.current?.abort();
        stop();
      };
    }, []);

    async function read(playlist) {
      current.current?.abort();
      const request = new AbortController();
      current.current = request;
      const next = playlist ? { ...state, playlist, contents: null } : {};
      set({ ...next, loading: true, error: null });
      try {
        const spotify = PlaylistMatchSpotify.create(Spicetify);
        if (playlist) {
          next.contents = await spotify.tracks(playlist.uri, request.signal);
        } else {
          setSong(spotify.currentTrack());
          next.playlists = await spotify.playlists();
        }
        if (!request.signal.aborted) set({ ...next, loading: false, error: null });
      } catch (error) {
        if (!request.signal.aborted) set({ ...next, loading: false, error: error.message || "Library read failed." });
      }
    }

    const { playlists, contents, loading, error } = state;
    return h("section", { className: "pm-library" },
      h("h2", null, h("span", { className: "pm-disc", "aria-hidden": true }), "PlaylistMatch",
        h("small", { className: "pm-muted" }, "v0.3.0")),
      h("h3", null, "Find a home for your music"),
      loading && h("p", { role: "status" }, state.playlist ? "Reading playlist..." : "Reading library..."),
      error && h("div", { role: "alert" }, error,
        h("button", { className: "pm-button", onClick: () => read(state.playlist) }, "Retry")),
      song && h("small", { className: "pm-muted" }, "SELECTED TRACK"),
      song && h("p", { className: "pm-song" }, label(song)),
      !song && !loading && !error && h("p", null, "Play a song in Spotify to find a playlist."),
      playlists?.length === 0 && h("p", null, "No owned or editable playlists found."),
      song && playlists?.length > 0 && h(Finder, { key: song.uri, song, playlists }),
      h("details", { className: "pm-tools" },
        h("summary", null, "Library tools"),
        playlists && h("p", { className: "pm-muted" }, playlists.length + " owned or editable playlists"),
        h("button", { className: "pm-button", disabled: loading, onClick: () => read() }, "Refresh library"),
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
      )
    );
  };
})();
