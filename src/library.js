var PlaylistMatchLibrary = (function () {
  const React = Spicetify.React;
  const h = React.createElement;
  const label = song => [song.artists.join(", "), song.title].filter(Boolean).join(" \u2014 ");

  const metadata = PlaylistMatchMetadata.create(PlaylistMatchEngine, {
    getItem: key => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value)
  });

  function lookupLabel(reason) {
    if (reason === "unlinked") return "no matching Spotify ID in Wikidata";
    if (reason === "untagged") return "matched, no usable genres";
    return reason || "lookup unavailable";
  }

  function coverageDetails(rows, selected) {
    const gaps = [];
    for (const [uri, row] of rows) {
      if (uri === selected || !row.song) continue;
      const artist = row.song.artistUri ? lookupLabel(row.artistReason) : "no Spotify artist ID";
      gaps.push(h("li", { key: uri },
        h("strong", null, label(row.song)),
        h("p", null, "Track: " + lookupLabel(row.trackReason) + ". First artist: " + artist + ".")
      ));
    }
    return gaps.length > 0 && h("details", null,
      h("summary", null, "Why " + gaps.length + (gaps.length === 1 ? " song was skipped" : " songs were skipped")),
      h("ul", null, gaps)
    );
  }

  function Finder({ song, playlists, profiles }) {
    const [busy, setBusy] = React.useState(false);
    const [result, setResult] = React.useState(null);

    async function find() {
      setBusy(true);
      setResult(null);
      try {
        const evidence = await PlaylistMatchProfiles.evidenceFor(song, metadata);
        if (evidence.reason === "HTTP 429") {
          setResult({ message: "Wikidata rate limit reached. Try again later." });
          return;
        }
        const source = evidence.source === "artist" ? song.artists[0] + " (artist)" : "Track";
        const matches = profiles.size
          ? PlaylistMatchEngine.matchContents(evidence.genres, playlists, profiles, song.uri)
          : PlaylistMatchEngine.matchNames(evidence.genres, playlists);
        const message = evidence.failed.length ? "Lookup failed: " + evidence.reason + ". Try again later." :
          !evidence.genres.length ? "No genre data available for this song." :
          !matches.length && profiles.size ? "No shared genres with the analyzed songs. Check coverage under Analyze playlists." :
          !matches.length ? "No playlist names match these genres." : "";
        setResult({ source, evidence, matches, message });
      } catch (error) {
        setResult({ message: error.message || "Comparison failed. Try again later." });
      } finally {
        setBusy(false);
      }
    }

    return h("div", null,
      result?.evidence?.genres.length > 0 && h("p", { className: "pm-evidence" },
        result.source + (result.evidence.cached.length ? " (cached)" : "") + ": " +
        result.evidence.genres.map(tag => tag.name).join(" \u00b7 ")),
      h("p", { className: "pm-muted" }, profiles.size
        ? "Matching songs in " + profiles.size + (profiles.size === 1 ? " analyzed playlist" : " analyzed playlists")
        : "Matching playlist names. Expand Analyze playlists below to match its songs."),
      h("button", { className: "pm-button pm-find", disabled: busy, onClick: find },
        busy ? "Finding a playlist..." : "Find a playlist"),
      h("p", { className: "pm-muted pm-disclosure" },
        "Wikidata receives the track ID on a cache miss, then the first artist ID if needed."),
      h("div", { role: "status" }, result?.message),
      result?.matches?.length > 0 && h("section", { className: "pm-matches" },
        h("h3", null, "Best matches"),
        h("p", { className: "pm-muted" }, profiles.size ? "Genre similarity based on songs" : "Genre similarity based on playlist names"),
        result.matches.slice(0, 5).map((item, index) =>
          h("article", { key: item.uri, className: "pm-match" },
            h("h4", null, (index + 1) + ". " + item.name,
              h("span", { className: "pm-similarity" }, Math.round(item.score * 100) + "%")),
            h("div", { className: "pm-meter", "aria-hidden": true },
              h("span", { style: { width: Math.round(item.score * 100) + "%" } })),
            h("p", null, item.explanation),
            profiles.size > 0 && h("p", { className: "pm-muted" },
              (item.present ? "Already in playlist. Excluded from score. " : "") +
              item.covered + " of " + item.total + " songs with genres (" + item.tracks + " track, " + item.artists + " artist fallback)" +
              (item.covered < 3 ? " \u00b7 Limited evidence" : "")),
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
    const [profiles, setProfiles] = React.useState(new Map());
    const [progress, setProgress] = React.useState(null);
    const [notice, setNotice] = React.useState("");
    const analysis = React.useRef(null);

    async function analyze() {
      const { playlist, contents } = state;
      const job = new AbortController();
      analysis.current = job;
      setProgress({ done: 0, total: contents.tracks.length, hits: 0 });
      setNotice("");
      try {
        const rows = await PlaylistMatchProfiles.analyze(contents.tracks, metadata, job.signal, setProgress);
        if (!job.signal.aborted) {
          const updated = new Map(profiles);
          updated.set(playlist.uri, rows);
          setProfiles(updated);
          setNotice(playlist.name + " analyzed. Choose another playlist or click Find a playlist.");
        }
      } catch (error) {
        setNotice(job.signal.aborted ? "Analysis canceled. Completed lookups remain cached." : error.message);
      } finally {
        setProgress(null);
        analysis.current = null;
      }
    }
    React.useEffect(() => {
      read();
      const stop = PlaylistMatchSpotify.create(Spicetify).watchTrack(setSong);
      return () => {
        analysis.current?.abort();
        current.current?.abort();
        stop();
      };
    }, []);

    async function read(playlist) {
      current.current?.abort();
      setNotice("");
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
          if (!request.signal.aborted) setProfiles(new Map());
        }
        if (!request.signal.aborted) set({ ...next, loading: false, error: null });
      } catch (error) {
        if (!request.signal.aborted) set({ ...next, loading: false, error: error.message || "Library read failed." });
      }
    }

    const { playlists, contents, loading, error } = state;
    return h("section", { className: "pm-library" },
      h("h2", null, h("span", { className: "pm-disc", "aria-hidden": true }), "PlaylistMatch",
        h("small", { className: "pm-muted" }, "v0.4.0")),
      h("h3", null, "Find a home for your music"),
      loading && h("p", { role: "status" }, state.playlist ? "Reading playlist..." : "Reading library..."),
      error && h("div", { role: "alert" }, error,
        h("button", { className: "pm-button", onClick: () => read(state.playlist) }, "Retry")),
      song && h("small", { className: "pm-muted" }, "SELECTED TRACK"),
      song && h("p", { className: "pm-song" }, label(song)),
      !song && !loading && !error && h("p", null, "Play a song in Spotify to find a playlist."),
      playlists?.length === 0 && h("p", null, "No owned or editable playlists found."),
      song && playlists?.length > 0 && h(Finder, { key: JSON.stringify([song.uri, ...profiles.keys()]), song, playlists, profiles }),
      h("details", { className: "pm-tools pm-analysis" },
        h("summary", null, "Analyze playlists"),
        h("p", null, "Choose one playlist at a time. Once analyzed, only selected playlists compete. The current song is excluded from its own score."),
        playlists && h("p", { className: "pm-muted" }, playlists.length + " owned or editable playlists"),
        h("button", { className: "pm-button", disabled: loading || !!progress, onClick: () => read() }, "Refresh library"),
        playlists?.length > 0 && h("select", {
          className: "pm-select", "aria-label": "Choose a playlist", disabled: loading || !!progress,
          value: state.playlist?.uri || "",
          onChange: event => read(playlists.find(p => p.uri === event.target.value))
        }, h("option", { value: "", disabled: true }, "Choose a playlist"),
          playlists.map(p => h("option", { key: p.uri, value: p.uri }, p.name))),
        h("p", { className: "pm-muted" }, "On a cache miss, analysis sends each Spotify track ID to Wikidata and the first artist ID if needed. Allow several minutes per 100 songs. Profiles last until refresh or leaving this page."),
        contents?.tracks.length > 0 && !progress && h("button", { className: "pm-button", onClick: analyze },
          profiles.has(state.playlist.uri) ? "Analyze again" : "Analyze playlist"),
        progress && h("div", null,
          h("p", { role: "status" }, progress.done + " / " + progress.total + " songs checked, " + progress.hits + " cached lookups"),
          h("progress", { "aria-label": "Songs analyzed", value: progress.done, max: progress.total }),
          h("button", { className: "pm-button", onClick: () => analysis.current.abort() }, "Cancel analysis")
        ),
        notice && h("p", { role: "status" }, notice),
        profiles.size > 0 && h("div", null,
          h("button", { className: "pm-open", disabled: !!progress, onClick: () => {
            setProfiles(new Map());
            setNotice("");
          } }, "Clear profiles and match names"),
          playlists.filter(p => profiles.has(p.uri)).map(p => {
            const rows = profiles.get(p.uri);
            const summary = PlaylistMatchEngine.playlistProfile(rows, song?.uri);
            const top = summary.genres.sort((a, b) => b.weight - a.weight).slice(0, 4);
            return h("div", { key: p.uri, className: "pm-profile" },
              h("strong", null, p.name),
              h("p", null, summary.covered + " of " + summary.total + " songs with genres, " +
                summary.missing + " missing, " + summary.failed + " failed." +
                (summary.present ? " Selected song already present and excluded." : "")),
              summary.covered > 0 && h("p", null, summary.tracks + " from track genres, " + summary.artists + " from artist fallback."),
              coverageDetails(rows, song?.uri),
              top.length > 0 && h("p", null, top.map(tag => tag.name).join(", ")),
              !summary.covered && h("p", null, "No other tagged songs to compare.")
            );
          })
        ),
        contents && h("details", null,
          h("summary", null, "Preview tracks"),
          h("p", null, contents.total ? contents.tracks.length + " unique Spotify songs from " + contents.total + " entries" : "Empty playlist"),
          contents.tracks.slice(0, 10).map(song => h("p", { key: song.uri }, label(song))),
          contents.tracks.length > 10 && h("small", null, "Showing the first 10 songs.")
        )
      )
    );
  };
})();
