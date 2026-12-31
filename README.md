# PlaylistMatch

PlaylistMatch recommends a destination using the songs in your playlists. Recommendations are manual, deterministic and read-only.

## Find a playlist

Opening PlaylistMatch loads owned or editable playlists and follows the current song. Under **Analyze playlists**, filter by name and check the playlists you want to compare. **All playlists** selects every owned or editable playlist, including hidden rows. Click it again to deselect all. Changing the filter keeps hidden selections. Selecting alone does not start analysis. **Preview** reads a playlist locally without selecting it. Click **Analyze playlist** or **Analyze N playlists**, then **Find a playlist**. The top five positive matches explain the evidence and coverage. **Open playlist** navigates without editing.

Before analysis, matching uses playlist names. After analysis it compares only the analyzed playlists and ignores titles. Use **Clear profiles and match names** to switch back. The latest completed comparison is saved in Spotify desktop's IndexedDB database `playlistmatch`, store `profiles`, under the current Spotify account namespace. It includes playlist and track URIs, genre evidence and missing-data details. Shared songs reuse the same evidence. Closing Spotify, reopening the app or refreshing the library restores eligible profiles and checkboxes without rescanning. Changes to unchecked or checked boxes only take effect for matching after a successful analysis.

Reanalyze after editing songs. Saved profiles are snapshots and do not expire when individual metadata cache entries expire. Clearing profiles removes this account's comparison and keeps the separate genre lookup cache. Clearing Spotify app data can remove local results. A storage warning means changes may only be available in the current session. Each run rereads selected playlists, looks up each distinct song once across the batch and replaces the entire comparison set only on success. Refresh the library to discover new playlists. **Try demo matching** runs offline fixtures.

### Recovering a playlist scan

Some Spotify clients report zero or omit the offset on later pages. PlaylistMatch advances by the raw number of entries, checks for repeated pages and retries an inconsistent read from the beginning once. If Spotify still supplies a malformed page, the batch continues and lists skipped playlist names and entry positions. No rows from an incomplete playlist are scored. Choose **Use completed playlists only** to replace your saved set with the successful playlists or **Discard this run** to leave it alone. Network failures and cancellation still stop the scan. Preview and fresh evaluation require complete reads.

## Scoring and evaluation

The local baseline compares Spotify artist credits (25), album identity (15) and release decade (5) when Spotify supplies them. Reanalyze older profiles once to add these fields. Album dates describe the available edition. Each URI counts once, and the selected track is left out of every candidate. A credit match counts once even when several artists overlap.

Optional Wikidata enrichment (25) compares normalized tags by weighted Jaccard. Only enabled scans send track and first artist IDs on cache misses. Before analysis, the manual name matcher still uses Wikidata. Track hits and misses are cached locally for seven days and one day respectively. Network errors are retriable. MusicBrainz and ListenBrainz remain disabled in the client.

The signal registry in src/signals.js also supports externally supplied related artists (20) and recordings (10). The weights are adjustable hypotheses. Missing observations are skipped, while known disagreements count as zero. Ranking uses weighted mean similarity times the square root of weighted evidence coverage times support / (support + 2). Support is the largest number of distinct positive tracks on any one signal. Score breakdown shows the contributing evidence. These numbers are not probabilities.

Under **Analyze playlists**, expand **Evaluate recommendations** with at least two analyzed playlists. **Evaluate full library** checks every distinct saved track with fixed weights, without retuning, external calls or writes. It removes the query URI from all candidate playlists and treats any original membership as a hit. Full results include an always-pick-the-largest comparison, songs with and without another shared artist, and counts of hits and abstentions. The detail list previews 150 queries. All queries count toward metrics.

**Run local evaluation** uses the saved sample. **Test fresh Spotify data** reads the same playlists without changing saved profiles or calling external providers. Both quick runs sample up to 150 distinct songs and tune on one third. Top 1, Top 3 and mean reciprocal rank count abstentions as zero. Coverage measures how often a recommendation is made. Tuning never changes settings.

See [provider research](RESEARCH.md) before enabling another metadata source.

## Requirements

- Spotify desktop
- Spicetify installed and working
- Node.js 20+ (only needed for local tests; the app itself has no runtime npm dependencies)

## Install into Spicetify

Run either command from the repository root to install or refresh the app. Both commands restart Spotify through Spicetify.

- Windows PowerShell: powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
- Bash: ash ./install.sh (WSL uses the Windows installer when spicetify.exe is on PATH.)

Open PlaylistMatch in the sidebar and select **Find a playlist**.

## Development checks

```bash
npm test
npm run check
```

## Architecture

- `index.js`: Spicetify entry point.
- `src/engine.js`: pure, platform-independent matching logic.
- `src/demo-data.js`: temporary fixtures.
- `src/app.js`: React UI using Spicetify's bundled React.
- `style.css`: Spotify-themed UI.
- `tests/engine.test.js`: matching-engine tests.

## Integration and roadmap

The UI calls src/spotify.js for a snapshot of [Player.data](https://spicetify.app/docs/development/api-wrapper/methods/player) and [internal Platform APIs](https://spicetify.app/docs/development/api-wrapper/methods/platform). Checked against local Spotify 1.2.92.148 with Spicetify 2.46.7. RootlistAPI.getContents() returns a folder tree. PlaylistAPI.getContents(uri, { offset, limit }) returns items and totalLength. Advance by raw rows including skipped entries. Internal contracts can change. In Spotify, verify a nested playlist with over 50 entries, an empty playlist, and refresh during paused playback before relying on a new client version.

Keep all comparisons manual and the engine independent of Spotify. No backend or inference service is required.
