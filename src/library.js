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

  function resultDetails(item) {
    const prefix = item.present ? "Already in playlist. Excluded from score. " : "";
    const weak = item.support < 3 || item.coverage < 0.4 ||
      item.evidence.every(part => part.id === "era" || !part.hits);
    const warning = weak ? " · Limited evidence" : "";
    return prefix + Math.round(item.coverage * 100) + "% evidence coverage across " + item.total +
      (item.total === 1 ? " other song" : " other songs") + warning;
  }

  function Finder({ song, playlists, profiles }) {
    const [busy, setBusy] = React.useState(false);
    const [result, setResult] = React.useState(null);

    const [useGenres, setUseGenres] = React.useState(true);
    const allowGenres = !profiles.size || [...profiles.values()].some(rows => {
      for (const row of rows.values()) if (row.genres.length) return true;
      return false;
    });

    async function find() {
      setBusy(true);
      setResult(null);
      try {
        if (profiles.size) {
          const local = PlaylistMatchSignals.local;
          const known = [...profiles.values()].map(rows => rows.get(song.uri));
          const saved = known.find(row => row?.genres.length);
          const stored = known.find(row => row?.albumUri || row?.year);
          const query = { ...song, genres: [] };
          if (!query.artistUris?.length) query.artistUris = known.find(row => row?.artistUris?.length)?.artistUris;
          query.albumUri ??= stored?.albumUri;
          query.year ??= stored?.year;
          const measure = track => PlaylistMatchSignals.measure(track, playlists, profiles);
          let matches = PlaylistMatchSignals.rank(measure(query), local);
          let warning = "";
          if (allowGenres && useGenres) {
            const evidence = saved || await PlaylistMatchProfiles.evidenceFor(song, metadata)
              .catch(() => ({ genres: [], failed: ["wikidata"] }));
            if (evidence.genres.length) {
              matches = PlaylistMatchSignals.rank(measure({ ...query, genres: evidence.genres }),
                { ...local, genre: PlaylistMatchSignals.weights.genre });
            } else if (evidence.failed?.length) {
              warning = "Genre lookup unavailable. Using Spotify evidence only.";
            }
          }
          const message = !matches.length
            ? (warning || "No shared evidence in the analyzed playlists.") : warning;
          setResult({ matches, message });
          return;
        }
        const evidence = await PlaylistMatchProfiles.evidenceFor(song, metadata);
        if (evidence.reason === "HTTP 429") {
          setResult({ message: "Wikidata rate limit reached. Try again later." });
          return;
        }
        const source = evidence.source === "artist" ? song.artists[0] + " (artist)" : "Track";
        const matches = PlaylistMatchEngine.matchNames(evidence.genres, playlists);
        const message = evidence.failed.length ? "Lookup failed: " + evidence.reason + ". Try again later." :
          !evidence.genres.length ? "No genre data available for this song." :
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
      profiles.size > 0 && allowGenres && h("label", { className: "pm-all" },
        h("input", { type: "checkbox", value: "compare-genres", disabled: busy, checked: useGenres,
          onChange: () => { setUseGenres(!useGenres); setResult(null); } }), "Use saved genres and look up missing track genres"),
      h("button", { className: "pm-button pm-find", disabled: busy, onClick: find },
        busy ? "Finding a playlist..." : "Find a playlist"),
      h("p", { className: "pm-muted pm-disclosure" }, allowGenres && useGenres
        ? "Genre lookup sends the track ID and, if needed, first artist ID to Wikidata on cache misses."
        : "Compares Spotify artist IDs, albums and release decades locally."),
      h("div", { role: "status" }, result?.message),
      result?.matches?.length > 0 && h("section", { className: "pm-matches" },
        h("h3", null, "Best matches"),
        h("p", { className: "pm-muted" }, profiles.size
          ? "Match scores account for similarity, evidence coverage and supporting songs. They are not probabilities."
          : "Genre similarity based on playlist names"),
        result.matches.slice(0, 5).map((item, index) =>
          h("article", { key: item.uri, className: "pm-match" },
            h("h4", null, (index + 1) + ". " + item.name,
              h("span", { className: "pm-similarity" }, Math.round(item.score * 100) + "%")),
            h("div", { className: "pm-meter", "aria-hidden": true },
              h("span", { style: { width: Math.round(item.score * 100) + "%" } })),
            h("p", null, item.explanation),
            item.evidence && h("p", { className: "pm-muted" }, resultDetails(item)),
            item.evidence && h("details", null,
              h("summary", null, "Score breakdown"),
              h("p", null, "Similarity " + (item.similarity * 100).toFixed(1) + "%, evidence coverage " +
                (item.coverage * 100).toFixed(1) + "%, at least " + item.support + " supporting songs."),
              item.evidence.map(part => h("p", { key: part.id },
                part.label + ": " + part.hits + " of " + part.observed + " comparable songs, " +
                (part.contribution * 100).toFixed(1) + " similarity points"))
            ),
            h("button", {
              className: "pm-open",
              onClick: () => PlaylistMatchSpotify.create(Spicetify).openPlaylist(item.uri)
            }, "Open playlist")
          ))
      )
    );
  }

  function Evaluation({ profiles, playlists }) {
    const [report, setReport] = React.useState(null);
    const [status, setStatus] = React.useState("");
    const current = React.useRef(null);
    React.useEffect(() => () => {
      current.current?.abort();
      current.current = null;
    }, []);
    const names = new Map(playlists.map(p => [p.uri, p.name]));
    const percent = value => (value * 100).toFixed(1) + "%";
    async function run(fresh = false, full = false) {
      if (current.current) return;
      const job = new AbortController();
      current.current = job;
      setReport(null);
      setStatus("Preparing evaluation...");
      try {
        let input = profiles;
        if (fresh) {
          const choices = playlists.filter(item => profiles.has(item.uri));
          input = await PlaylistMatchProfiles.analyzeSelection(
            choices, PlaylistMatchSpotify.create(Spicetify), null, job.signal, info => {
              if (info.reading !== undefined) setStatus("Reading " + info.reading + "...");
            }
          );
        }
        const result = await PlaylistMatchEvaluation.run(input, { full,
          signal: job.signal, progress: (done, total) => setStatus(done + " / " + total + " songs evaluated")
        });
        if (!job.signal.aborted) {
          setReport({ ...result, fresh });
          setStatus("");
        }
      } catch (error) {
        if (current.current === job) setStatus(job.signal.aborted ? "Evaluation canceled." : error.message);
      } finally {
        current.current = null;
      }
    }
    return h("details", { className: "pm-benchmark" },
      h("summary", null, "Evaluate recommendations"),
      h("p", null, "Full library tests every saved song with fixed weights. The quick test samples up to 150 songs and tunes separately. Each song is removed from every playlist before ranking."),
      !current.current && h("button", { className: "pm-button", onClick: () => run(false, true) }, "Evaluate full library"),
      h("button", { className: "pm-open", onClick: current.current ? () => current.current?.abort() : () => run() },
        current.current ? "Cancel evaluation" : "Run local evaluation"),
      !current.current && h("button", { className: "pm-open", onClick: () => run(true) }, "Test fresh Spotify data"),
      h("p", { className: "pm-muted" }, "Fresh reads use the same analyzed playlists, skip external providers and leave your saved profiles intact."),
      h("p", { role: "status" }, status),
      report && h("div", null,
        h("strong", null, report.full ? "Full library · Fixed weights" : report.fresh ? "Fresh Spotify data" : "Saved profiles"),
        report.coverage.spotify === 0 && h("p", { role: "alert" },
          "No local artist, album or year data in this snapshot. Use Test fresh Spotify data or reanalyze."),
        report.scores.local.n < 20 && h("p", null, "Small test sample. Check a larger set before changing weights."),
        h("p", null, report.total + " unique songs · " + report.tuning + " tuning · " + report.scores.local.n + " test"),
        report.full && h("p", null, report.playlistCount + " playlists · " + report.first + " first-choice hits · " +
          report.three + " top-three hits · " + report.abstained + " unanswered · " + report.multi +
          " songs in multiple playlists · " + report.isolated + " with only single-song destinations"),
        h("p", null, "Spotify metadata: " + report.coverage.spotify + " · Wikidata genres: " + report.coverage.wikidata),
        h("p", null, Object.entries(report.coverage).filter(([key]) => PlaylistMatchSignals.signals[key])
          .map(([key, n]) => PlaylistMatchSignals.signals[key].label + " " + n).join(" · ")),
        Object.entries(report.providers).map(([id, stats]) => h("p", { key: id },
          id + ": " + stats.hits + " hits, " + stats.misses + " misses, " + stats.errors + " errors across " + stats.attempts + " songs.")),
        h("p", null, "Top 1 and Top 3 count any original playlist. MRR averages reciprocal ranks. Coverage counts songs with a result."),
        h("div", { className: "pm-table-wrap" }, h("table", null,
          h("thead", null, h("tr", null, ["Signals", "Top 1", "Top 3", "MRR", "Coverage"].map(title => h("th", { key: title }, title)))),
          h("tbody", null, Object.entries(report.scores).map(([name, score]) =>
            h("tr", { key: name }, h("td", null, name), h("td", null, percent(score.top1)),
              h("td", null, percent(score.top3)), h("td", null, score.mrr.toFixed(3)), h("td", null, percent(score.coverage)))))
        )),
        h("details", null, h("summary", null, report.full && report.total > 150 ? "First 150 local test results" : "Local test results by song"),
          h("ol", null, report.samples.slice(0, 150).map((sample, i) => h("li", { key: sample.uri },
            h("strong", null, "Song " + (i + 1) + " (" + sample.uri.slice(-6) + ")"), " · " + sample.memberships.map(uri => names.get(uri)).join(", ") + ": " + (sample.rank ? "first correct rank " + sample.rank :
              sample.predictions.length ? "no correct playlist" : "no recommendation") +
            " · Predicted: " + (sample.predictions.map(uri => names.get(uri)).join(", ") || "none"))))),

        report.tuned && h("p", null, "Tuning candidate: " + Object.entries(report.tuned).map(([key, value]) => key + " " + value).join(", ") +
          ". Scores include songs with no recommendation. Tuning does not change your settings.")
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
    const [snapshot, setSnapshot] = React.useState({ profiles: new Map() });
    const { profiles, savedAt } = snapshot;
    const [saving, setSaving] = React.useState(false);
    const [storageWarning, setStorageWarning] = React.useState("");
    const [progress, setProgress] = React.useState(null);
    const [notice, setNotice] = React.useState("");
    const [partial, setPartial] = React.useState(null);
    const analysis = React.useRef(null);
    const [includeGenres, setIncludeGenres] = React.useState(false);
    const [selected, setSelected] = React.useState(new Set());
    const [query, setQuery] = React.useState("");
    const [revision, setRevision] = React.useState(0);

    const { picker, counts, setCounts } = usePlaylistCounts(state.playlists, query);

    function toggle(uri) {
      const next = new Set(selected);
      if (next.has(uri)) next.delete(uri);
      else next.add(uri);
      setSelected(next);
      setPartial(null);
      setNotice("");
    }

    function toggleAll() {
      setSelected(selected.size === state.playlists.length ? new Set() : new Set(state.playlists.map(p => p.uri)));
      setPartial(null);
      setNotice("");
    }

    async function clearProfiles() {
      setSaving(true);
      try {
        if (state.account) await PlaylistMatchStorage.clear(state.account);
        setSnapshot({ profiles: new Map() });
        setSelected(new Set());
        setPartial(null);
        setNotice("");
        setStorageWarning("");
      } catch {
        setStorageWarning("Could not delete saved profiles. Please retry.");
      } finally {
        setSaving(false);
      }
    }

    async function publish(updated, job) {
      setSaving(true);
      try {
        let timestamp;
        try {
          timestamp = await PlaylistMatchStorage.save(state.account, updated);
          setStorageWarning("");
        } catch {
          setStorageWarning("Could not save this comparison. It is available only on this page. Any previous saved set remains on disk.");
        }
        if (job?.signal.aborted) return;
        setSnapshot({ profiles: updated, savedAt: timestamp });
        set({ ...state, contents: null, playlist: null });
        setRevision(revision + 1);
        setSelected(new Set(updated.keys()));
        setPartial(null);
        setNotice("Analysis complete. Click Find a playlist to compare the selected playlists.");
      } finally {
        setSaving(false);
      }
    }

    async function analyze() {
      const choices = state.playlists.filter(p => selected.has(p.uri));
      if (!choices.length || analysis.current) return;
      const job = new AbortController();
      analysis.current = job;
      setProgress({ active: [choices[0].uri], reading: choices[0].name, done: 0, total: choices.length });
      setPartial(null);
      setNotice("");
      const skipped = [];
      try {
        const updated = await PlaylistMatchProfiles.analyzeSelection(
          choices, PlaylistMatchSpotify.create(Spicetify), includeGenres ? metadata : null, job.signal,
          setProgress, issue => skipped.push(issue)
        );
        if (job.signal.aborted) return;
        if (skipped.length) {
          setPartial({ updated, skipped });
          return;
        }
        await publish(updated, job);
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
      setPartial(null);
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
          next.account = spotify.accountId();
          next.playlists = await spotify.playlists();
          if (request.signal.aborted) return;
          let restored = { profiles: new Map() };
          let warning = "";
          try {
            restored = await PlaylistMatchStorage.load(next.account, next.playlists);
          } catch {
            warning = "Local profiles unavailable. Check Spotify account and device storage.";
          }
          if (!request.signal.aborted) {
            setSnapshot(restored);
            setStorageWarning(warning);
            setRevision(value => value + 1);
            setCounts(new Map());
            setSelected(new Set(restored.profiles.keys()));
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
        h("small", { className: "pm-muted" }, "v0.8.2")),
      h("h3", null, "Find a home for your music"),
      loading && h("p", { role: "status" }, state.playlist ? "Reading playlist..." : "Reading library..."),
      error && h("div", { role: "alert" }, error,
        h("button", { className: "pm-button", onClick: () => read(state.playlist) }, "Retry")),
      song && h("small", { className: "pm-muted" }, "SELECTED TRACK"),
      song && h("p", { className: "pm-song" }, label(song)),
      !song && !loading && !error && h("p", null, "Play a song in Spotify to find a playlist."),
      playlists?.length === 0 && h("p", null, "No owned or editable playlists found."),
      song && playlists?.length > 0 && h(Finder, { key: song.uri + ":" + revision + ":" + profiles.size, song, playlists, profiles }),
      savedAt && h("p", { className: "pm-muted" }, "Saved locally " + new Date(savedAt).toLocaleString() + ". Reanalyze after playlist edits."),
      storageWarning && h("p", { role: "alert" }, storageWarning),
      h("details", { className: "pm-tools pm-analysis" },
        h("summary", null, "Analyze playlists"),
        h("p", null, "Select playlists, then analyze to replace the comparison set. The current song is excluded from its own score."),
        playlists && h("p", { className: "pm-muted" }, playlists.length + " owned or editable playlists"),
        h("button", { className: "pm-button", disabled: loading || !!progress || saving, onClick: () => read() }, "Refresh library"),
        playlists?.length > 0 && h("div", null,
          h("input", {
            type: "search", className: "pm-select", placeholder: "Filter playlists",
            "aria-label": "Filter playlists", value: query, onChange: event => setQuery(event.target.value)
          }),
          h("label", { className: "pm-all" },
            h("input", {
              type: "checkbox", checked: selected.size === playlists.length,
              ref: node => { if (node) node.indeterminate = selected.size > 0 && selected.size < playlists.length; },
              disabled: loading || !!progress || saving, onChange: toggleAll
            }), "All playlists"
          ),
          h("p", { role: "status" }, selected.size + " selected across all filters"),
          h("div", { className: "pm-picker", ref: picker },
            playlists.filter(p => p.name.toLowerCase().includes(query.trim().toLowerCase())).map(p =>
              h("div", { key: p.uri, className: "pm-choice", "data-playlist": p.count == null ? p.uri : undefined, "aria-busy": !!progress?.active.includes(p.uri) },
                h("label", null,
                  h("input", { type: "checkbox", value: p.uri, checked: selected.has(p.uri),
                    disabled: !!progress || loading || saving, onChange: () => toggle(p.uri) }), rowStatus(p, progress), p.name),
                h("span", { className: "pm-count", title: "Playlist size before filtering or removing duplicates" }, countLabel(counts.get(p.uri) ?? p.count)),
                h("button", { className: "pm-preview", disabled: loading || !!progress || saving,
                  "aria-label": "Preview " + p.name, onClick: () => read(p) }, "Preview")
              ))
          )
        ),
        h("label", { className: "pm-all" },
          h("input", { type: "checkbox", value: "genres", checked: includeGenres,
            disabled: loading || !!progress || saving, onChange: () => setIncludeGenres(!includeGenres) }),
          "Include Wikidata genres"),
        h("p", { className: "pm-muted" }, includeGenres
          ? "Combine genres with local signals. Cache misses send track IDs and first artist IDs to Wikidata. Allow several minutes per 100 songs."
          : "Compare artists, albums and release decades locally. Missing metadata is skipped."),
        playlists?.length > 0 && !progress && !saving && h("button", {
          className: "pm-button", disabled: loading || !selected.size, onClick: analyze
        }, selected.size === 1 ? "Analyze playlist" : "Analyze " + selected.size + " playlists"),
        saving && h("p", { role: "status" }, "Updating local profiles..."),
        progress && !saving && h("div", null,
          h("p", { role: "status" }, progress.reading !== undefined
            ? "Reading " + progress.reading + " (" + (progress.done + 1) + " of " + progress.total + ")"
            : progress.done + " / " + progress.total + " unique songs checked, " + progress.hits + " cached lookups"),
          h("progress", { "aria-label": progress.reading !== undefined ? "Playlists read" : "Songs analyzed", value: progress.done, max: progress.total }),
          h("button", { className: "pm-button", onClick: () => analysis.current.abort() }, "Cancel analysis")
        ),
        partial && h("div", { role: "alert", className: "pm-profile" },
          h("strong", null, partial.updated.size + " of " + (partial.updated.size + partial.skipped.length) +
            " playlists ready. Your previous comparison is unchanged."),
          h("p", null, "Spotify returned incomplete data twice for the following playlists:"),
          h("ul", null, partial.skipped.map(({ playlist, reason }) =>
            h("li", { key: playlist.uri }, playlist.name + " — " + reason))),
          partial.updated.size > 0 && h("button", { className: "pm-button", disabled: saving || loading,
            onClick: () => publish(partial.updated) }, "Use completed playlists only"),
          h("button", { className: "pm-open", disabled: saving || loading,
            onClick: () => setPartial(null) }, "Discard this run")
        ),
        notice && h("p", { role: "status" }, notice),
        profiles.size >= 2 && h(Evaluation, { key: revision, profiles, playlists }),
        profiles.size > 0 && h("div", null,
          h("button", { className: "pm-open", disabled: loading || !!progress || saving,
            onClick: clearProfiles }, "Clear profiles and match names"),
          playlists.filter(p => profiles.has(p.uri)).map(p => {
            const rows = profiles.get(p.uri);
            const summary = PlaylistMatchEngine.playlistProfile(rows, song?.uri);
            const top = summary.genres.sort((a, b) => b.weight - a.weight).slice(0, 4);
            return h("div", { key: p.uri, className: "pm-profile" },
              h("strong", null, p.name),
              h("p", null, summary.identified + " of " + summary.total + " songs with Spotify artist IDs." +
                (summary.present ? " Selected song already present and excluded." : "")),
              h("p", null, summary.albums + " album IDs and " + summary.years + " release years across " + summary.total + " other songs."),
              summary.legacy > 0 && h("p", null, "Analyze again to add Spotify credits to this older profile."),
              summary.local === 0 && h("p", null, summary.covered + " of " + summary.total + " songs with genres, " +
                summary.missing + " missing, " + summary.failed + " failed."),
              summary.covered > 0 && h("p", null, summary.tracks + " from track genres, " + summary.artists + " from artist fallback."),
              coverageDetails(rows, song?.uri),
              top.length > 0 && h("p", null, top.map(tag => tag.name).join(", ")),
              !summary.covered && !summary.identified && h("p", null, "No other songs with usable evidence.")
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
