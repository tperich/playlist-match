# PlaylistMatch

A Spicetify Custom App that recommends an existing playlist for a selected song using deterministic genre similarity. No LLMs, no cloud backend.

## Find a playlist

Opening PlaylistMatch loads owned or editable playlists and follows the current song. Under **Analyze playlists**, filter by name and check the playlists you want to compare. **All playlists** selects every owned or editable playlist, including hidden rows. Click it again to deselect all. Changing the filter keeps hidden selections. Selecting alone does not start analysis. **Preview** reads a playlist locally without selecting it. Click **Analyze playlist** or **Analyze N playlists**, then **Find a playlist**. The top five positive matches show shared genres and coverage. **Open playlist** navigates without editing.

Before analysis, matching uses playlist names. After analysis it compares only the analyzed playlists and ignores titles. Use **Clear profiles and match names** to switch back. The latest completed comparison is saved in Spotify desktop's IndexedDB database `playlistmatch`, store `profiles`, under the current Spotify account namespace. It includes playlist and track URIs, genre evidence and missing-data details. Shared songs reuse the same evidence. Closing Spotify, reopening the app or refreshing the library restores eligible profiles and checkboxes without rescanning. Changes to unchecked or checked boxes only take effect for matching after a successful analysis.

Reanalyze after editing songs. Saved profiles are snapshots and do not expire when individual metadata cache entries expire. Clearing profiles removes this account's comparison and keeps the separate genre lookup cache. Clearing Spotify app data can remove local results. A storage warning means changes may only be available in the current session. Each run rereads selected playlists, looks up each distinct song once across the batch and replaces the entire comparison set only on success. Refresh the library to discover new playlists. **Try demo matching** runs offline fixtures.

## What analysis does

Each distinct track URI counts once. On a cache miss Wikidata receives a Spotify track ID and, if necessary, the first artist ID. No playlist name or playlist ID is sent. A cold 100-song scan can require 200 serial lookups. Cancel stops after the current lookup. A rate limit or three consecutive failed songs stops further work. Retry reuses completed cache entries. A canceled run never replaces a completed profile.

Each tagged track splits one vote across its normalized genres in proportion to their weights. Artist fallback splits half a vote. Divide accumulated votes by total contributed weight. Exclude the selected URI before scoring and report existing membership. Missing and failed lookups contribute no votes. A profile without usable evidence receives no recommendation. Fewer than three contributing songs trigger a limited evidence label. A high score can still have low coverage.

## Keyless genre lookup

Each manual cache miss sends one Spotify ID to [Wikidata](https://query.wikidata.org/). No developer account or API key is required. Track and artist evidence stay separate. Missing links and missing genres both produce empty results. A cached miss expires after one day and a hit after seven days. Network errors are not cached. Requests share a queue with a 1.1 second gap and a 15-second timeout.

The lookup uses [Spotify track ID](https://www.wikidata.org/wiki/Property:P2207) or [artist ID](https://www.wikidata.org/wiki/Property:P1902) with [genre](https://www.wikidata.org/wiki/Property:P136). MusicBrainz remains disabled pending transport verification. Keep bulk indexing off the public query service until coverage and usage limits have been evaluated.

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

## Matching notes

Playlist profiles are built from track-level genre tags. Weighted Jaccard similarity is used for the initial ranking. Parent genres receive a reduced weight so broad tags like `rock` do not dominate specific styles. Match percentages are similarity scores, not probabilities.
