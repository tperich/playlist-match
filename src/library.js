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

  function rowStatus(playlist, progress) {
    if (progress?.active.includes(playlist.uri)) {
      const action = progress.reading !== undefined ? "Reading " : "Analyzing ";
      return h("span", { className: "pm-spinner", role: "img", "aria-label": action + playlist.name });
    }
    if (progress?.complete?.includes(playlist.uri)) {
      return h("span", { className: "pm-done", role: "img", "aria-label": "Checked " + playlist.name }, "\u2713");
    }
    return null;
  }

  function countLabel(count) {
    if (count == null) return "\u2014";
    return count.toLocaleString() + (count === 1 ? " song" : " songs");
  }

  function usePlaylistCounts(playlists, query) {
    const picker = React.useRef(null);
    const [counts, setCounts] = React.useState(new Map());
    React.useEffect(() => {
      const root = picker.current;
      if (!root || !playlists || typeof IntersectionObserver === "undefined") return;
      const spotify = PlaylistMatchSpotify.create(Spicetify);
      const visible = new Set();
      let stopped = false;
      let running = 0;
      function pump() {
        while (!stopped && running < 2 && visible.size) {
          const row = visible.values().next().value;
          visible.delete(row);
          observer.unobserve(row);
          const uri = row.dataset.playlist;
          running++;
          spotify.playlistSize(uri).catch(() => null).then(count => {
            if (!stopped) setCounts(previous => previous.has(uri) ? previous : new Map(previous).set(uri, count));
            running--;
            pump();
          });
        }
      }
      const observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target);
          else visible.delete(entry.target);
        }
        pump();
      }, { root });
      for (const row of root.querySelectorAll("[data-playlist]")) {
        if (!counts.has(row.dataset.playlist)) observer.observe(row);
      }
      return () => {
        stopped = true;
        observer.disconnect();
      };
    }, [playlists, query]);
    return { picker, counts, setCounts };
  }

  return function Library() {
    const [state, set] = React.useState({ loading: true });
    const [song, setSong] = React.useState(null);
    const current = React.useRef(null);
    const [profiles, setProfiles] = React.useState(new Map());
    const [progress, setProgress] = React.useState(null);
    const [notice, setNotice] = React.useState("");
    const analysis = React.useRef(null);
    const [selected, setSelected] = React.useState(new Set());
    const [query, setQuery] = React.useState("");
    const [revision, setRevision] = React.useState(0);

    const { picker, counts, setCounts } = usePlaylistCounts(state.playlists, query);

    function toggle(uri) {
      const next = new Set(selected);
      if (next.has(uri)) next.delete(uri);
      else next.add(uri);
      setSelected(next);
      setNotice("");
    }

    async function analyze() {
      const choices = state.playlists.filter(p => selected.has(p.uri));
      if (!choices.length || analysis.current) return;
      const job = new AbortController();
      analysis.current = job;
      setProgress({ active: [choices[0].uri], reading: choices[0].name, done: 0, total: choices.length });
      setNotice("");
      try {
        const updated = await PlaylistMatchProfiles.analyzeSelection(
          choices, PlaylistMatchSpotify.create(Spicetify), metadata, job.signal, setProgress
        );
        if (!job.signal.aborted) {
          setProfiles(updated);
          set({ ...state, contents: null, playlist: null });
          setRevision(revision + 1);
          setNotice("Analysis complete. Click Find a playlist to compare the selected playlists.");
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
          if (!request.signal.aborted) setCounts(previous => new Map(previous).set(playlist.uri, next.contents.total));
        } else {
          setSong(spotify.currentTrack());
          next.playlists = await spotify.playlists();
          if (!request.signal.aborted) {
            setProfiles(new Map());
            setCounts(new Map());
            setSelected(new Set());
            setQuery("");
          }
        }
        if (!request.signal.aborted) set({ ...next, loading: false, error: null });
      } catch (error) {
        if (!request.signal.aborted) set({ ...next, loading: false, error: error.message || "Library read failed." });
      }
    }

    const { playlists, contents, loading, error } = state;
    return h("section", { className: "pm-library" },
      h("h2", null, h("span", { className: "pm-disc", "aria-hidden": true }), "PlaylistMatch",
        h("small", { className: "pm-muted" }, "v0.5.0")),
      h("h3", null, "Find a home for your music"),
      loading && h("p", { role: "status" }, state.playlist ? "Reading playlist..." : "Reading library..."),
      error && h("div", { role: "alert" }, error,
        h("button", { className: "pm-button", onClick: () => read(state.playlist) }, "Retry")),
      song && h("small", { className: "pm-muted" }, "SELECTED TRACK"),
      song && h("p", { className: "pm-song" }, label(song)),
      !song && !loading && !error && h("p", null, "Play a song in Spotify to find a playlist."),
      playlists?.length === 0 && h("p", null, "No owned or editable playlists found."),
      song && playlists?.length > 0 && h(Finder, { key: song.uri + ":" + revision + ":" + profiles.size, song, playlists, profiles }),
      h("details", { className: "pm-tools pm-analysis" },
        h("summary", null, "Analyze playlists"),
        h("p", null, "Select playlists, then analyze to replace the comparison set. The current song is excluded from its own score."),
        playlists && h("p", { className: "pm-muted" }, playlists.length + " owned or editable playlists"),
        h("button", { className: "pm-button", disabled: loading || !!progress, onClick: () => read() }, "Refresh library"),
        playlists?.length > 0 && h("div", null,
          h("input", {
            type: "search", className: "pm-select", placeholder: "Filter playlists",
            "aria-label": "Filter playlists", value: query, onChange: event => setQuery(event.target.value)
          }),
          h("p", { role: "status" }, selected.size + " selected across all filters"),
          h("div", { className: "pm-picker", ref: picker },
            playlists.filter(p => p.name.toLowerCase().includes(query.trim().toLowerCase())).map(p =>
              h("div", { key: p.uri, className: "pm-choice", "data-playlist": p.count == null ? p.uri : undefined, "aria-busy": !!progress?.active.includes(p.uri) },
                h("label", null,
                  h("input", { type: "checkbox", value: p.uri, checked: selected.has(p.uri),
                    disabled: !!progress || loading, onChange: () => toggle(p.uri) }), rowStatus(p, progress), p.name),
                h("span", { className: "pm-count", title: "Playlist size before filtering or removing duplicates" }, countLabel(counts.get(p.uri) ?? p.count)),
                h("button", { className: "pm-preview", disabled: loading || !!progress,
                  "aria-label": "Preview " + p.name, onClick: () => read(p) }, "Preview")
              ))
          )
        ),
        h("p", { className: "pm-muted" }, "On a cache miss, analysis sends each Spotify track ID to Wikidata and the first artist ID if needed. Allow several minutes per 100 songs. Profiles last until refresh or leaving this page."),
        playlists?.length > 0 && !progress && h("button", {
          className: "pm-button", disabled: loading || !selected.size, onClick: analyze
        }, selected.size === 1 ? "Analyze playlist" : "Analyze " + selected.size + " playlists"),
        progress && h("div", null,
          h("p", { role: "status" }, progress.reading !== undefined
            ? "Reading " + progress.reading + " (" + (progress.done + 1) + " of " + progress.total + ")"
            : progress.done + " / " + progress.total + " unique songs checked, " + progress.hits + " cached lookups"),
          h("progress", { "aria-label": progress.reading !== undefined ? "Playlists read" : "Songs analyzed", value: progress.done, max: progress.total }),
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
          h("summary", null, "Preview tracks: " + state.playlist.name),
          h("p", null, contents.total ? contents.tracks.length + " unique Spotify songs from " + contents.total + " entries" : "Empty playlist"),
          contents.tracks.slice(0, 10).map(song => h("p", { key: song.uri }, label(song))),
          contents.tracks.length > 10 && h("small", null, "Showing the first 10 songs.")
        )
      )
    );
  };
})();
