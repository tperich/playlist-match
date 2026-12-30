# PlaylistMatch

A Spicetify Custom App that recommends an existing playlist for a selected song using deterministic genre similarity. No LLMs, no cloud backend.

## Find a playlist

Opening PlaylistMatch loads owned or editable playlists and follows the current song, including paused playback. Click **Find a playlist** to compare song genres with your playlist names. If the track has no usable genres or the lookup fails, the first artist supplies fallback genres when available. A rate limit stops the search. Changing songs clears the result without making external requests.

Up to five matches show weighted Jaccard similarity against genre terms in the title. A playlist named Stoner Metal can match a stoner rock tag through an alias. Arbitrary names need future track profiles. **Open playlist** opens the Spotify destination. All actions are read-only.

Expand **Library tools** to refresh or inspect the first ten distinct songs after pagination. **Try demo matching** runs the original fixtures offline.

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

Build weighted profiles from distinct tracks and explain coverage gaps before ranking. Keep all comparisons manual and the engine independent of Spotify. No backend or inference service is required.

## Matching notes

Playlist profiles are built from track-level genre tags. Weighted Jaccard similarity is used for the initial ranking. Parent genres receive a reduced weight so broad tags like `rock` do not dominate specific styles. Match percentages are similarity scores, not probabilities.
