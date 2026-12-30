var PlaylistMatchApp = (function () {
  const React = Spicetify.React;
  const h = React.createElement;

  class Demo extends React.Component {
    constructor(props) {
      super(props);
      this.state = {
        selectedTrackId: PlaylistMatchDemoData.tracks[0].id,
        results: [],
        searched: false,
        query: ""
      };
      this.findMatches = this.findMatches.bind(this);
      this.selectTrack = this.selectTrack.bind(this);
    }

    selectTrack(event) {
      this.setState({ selectedTrackId: event.target.value, results: [], searched: false });
    }

    findMatches() {
      const track = PlaylistMatchDemoData.tracks.find((item) => item.id === this.state.selectedTrackId);
      if (!track) return;
      const results = PlaylistMatchEngine.rankPlaylists(track.genres, PlaylistMatchDemoData.playlists);
      this.setState({ results, searched: true });
    }

    render() {
      const track = PlaylistMatchDemoData.tracks.find((item) => item.id === this.state.selectedTrackId);
      return h("main", { className: "pm-demo" },
        h("header", { className: "pm-header" },
          h("div", { className: "pm-mark" }, "♫"),
          h("div", null,
            h("div", { className: "pm-title" }, "PlaylistMatch"),
            h("div", { className: "pm-subtitle" }, "Find the right home for a song")
          ),
          h("span", { className: "pm-pill" }, "DEMO")
        ),
        h("section", { className: "pm-panel" },
          h("label", { className: "pm-label", htmlFor: "pm-track" }, "SELECT A TRACK"),
          h("select", { id: "pm-track", className: "pm-select", value: this.state.selectedTrackId, onChange: this.selectTrack },
            PlaylistMatchDemoData.tracks.map((item) => h("option", { key: item.id, value: item.id }, item.artist + " — " + item.title))
          ),
          h("div", { className: "pm-tags" }, (track ? track.genres : []).map((tag) => h("span", { className: "pm-tag", key: tag }, tag))),
          h("button", { className: "pm-button", onClick: this.findMatches }, "Find matching playlists")
        ),
        this.state.searched
          ? h("section", { className: "pm-results" },
              h("div", { className: "pm-results-heading" },
                h("h2", null, "Closest matches"),
                h("span", { className: "pm-muted" }, "Based on demo playlist profiles")
              ),
              this.state.results.slice(0, 5).map((item, index) =>
                h("article", { className: "pm-result", key: item.id },
                  h("div", { className: "pm-result-top" },
                    h("div", { className: "pm-rank" }, String(index + 1).padStart(2, "0")),
                    h("div", { className: "pm-result-name" }, item.name),
                    h("strong", { className: "pm-score" }, Math.round(item.score * 100) + "%")
                  ),
                  h("div", { className: "pm-trackcount" }, item.trackCount + " tracks · " + item.explanation),
                  h("div", { className: "pm-meter" }, h("span", { style: { width: Math.round(item.score * 100) + "%" } }))
                )
              ),
              h("p", { className: "pm-footnote" }, "Scores are similarity measures, not probabilities. Demo data only; no Spotify library changes are made.")
            )
          : h("section", { className: "pm-empty" },
              h("div", { className: "pm-empty-icon" }, "⌕"),
              h("h2", null, "Ready when you are"),
              h("p", null, "Choose a track and run a local comparison against the sample playlists.")
            ),
        h("footer", { className: "pm-footer" }, "MVP 0.1 · Manual recommendations · No AI")
      );
    }
  }

  function App() {
    const [demo, setDemo] = React.useState(false);
    return h("div", { className: "pm-shell" },
      h(PlaylistMatchLibrary),
      h("details", { className: "pm-tools", onToggle: event => setDemo(event.currentTarget.open) },
        h("summary", null, "Try demo matching"),
        demo && h(Demo))
    );
  }

  return App;
})();