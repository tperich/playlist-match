# PlaylistMatch

A Spicetify Custom App that recommends an existing playlist for a selected song using deterministic genre similarity. No LLMs, no cloud backend.

## Phase 1 — read-only library inspection

Open PlaylistMatch and click **Load library** to capture the current song (including paused playback) and list owned or editable playlists inside folders. Select a playlist to read all pages and preview ten distinct songs. Refresh after changing songs. Episodes, local files and unavailable rows without track identity are skipped. Repeated track URIs count once per playlist. Followed playlists without edit rights are excluded.

**Try demo matching** runs the original fixture ranking offline. Live recommendations need genre profiles first. Playlist inspection is read-only. To inspect tags for the current song, open **Check Last.fm tags**, enter your own Last.fm API key and click **Look up tags**. This sends the title and first artist to Last.fm on cache misses. The key is held in component memory and sent in the API query. Avoid sharing network logs. Local storage contains title, first artist and tags. Positive entries expire after seven days and misses after one day. Expired entries are replaced on demand.

## Metadata providers

src/metadata.js serializes requests per provider with a 1.1 second gap and an eight-second timeout per fetch. Concurrent lookups share work. Each provider's strongest tag gets weight 1. The engine takes the maximum weight per normalized tag. Community tags may include non-genres. Provider failures are reported separately and never cached.

MusicBrainz recording search requires an identifying User-Agent. Chromium can drop it, so the adapter is available for tests and a future verified transport only. See [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API), [MDN](https://developer.mozilla.org/en-US/docs/Glossary/Forbidden_request_header) and [Last.fm](https://www.last.fm/api/show/track.getTopTags).

## Requirements

- Spotify desktop
- Spicetify installed and working
- Node.js 20+ (only needed for local tests; the app itself has no runtime npm dependencies)

## Install into Spicetify

Run either command from the repository root to install or refresh the app. Both commands restart Spotify through Spicetify.

- Windows PowerShell: powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
- Bash: ash ./install.sh (WSL uses the Windows installer when spicetify.exe is on PATH.)

Open PlaylistMatch in the sidebar and select **Load library**.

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
