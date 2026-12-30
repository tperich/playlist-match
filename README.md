# PlaylistMatch

A Spicetify Custom App that recommends an existing playlist for a selected song using deterministic genre similarity. No LLMs, no cloud backend.

## Current status: MVP 0.1

The first vertical slice is implemented:
- Spicetify Custom App shell and sidebar manifest.
- Manual track selection using fixture data.
- Genre normalization and parent-genre expansion.
- Weighted Jaccard ranking of playlist profiles.
- Ranked results with match scores and short explanations.
- Unit tests for normalization and matching.

**Important:** this version uses demo tracks and demo playlists. It does not yet read your Spotify library or call MusicBrainz/Last.fm. It does not modify playlists.

## Requirements

- Spotify desktop
- Spicetify installed and working
- Node.js 20+ (only needed for local tests; the app itself has no runtime npm dependencies)

## Install into Spicetify

Copy the `PlaylistMatch` folder into:

- Windows: `%appdata%\\spicetify\\CustomApps\\playlistmatch`
- Linux/macOS: `~/.config/spicetify/CustomApps/playlistmatch`

Then run:

```bash
spicetify config custom_apps playlistmatch
spicetify apply
```

Restart Spotify if the app does not appear.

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

## Next vertical slice

1. Implement `SpicetifyAdapter` to enumerate the user's playlists and their tracks.
2. Build and persist genre profiles for each playlist.
3. Add MusicBrainz and Last.fm metadata providers with throttling and caching.
4. Replace demo fixtures with real library data.
5. Add explicit, user-confirmed "Add to playlist" only after recommendation quality is validated.

## Matching notes

Playlist profiles are built from track-level genre tags. Weighted Jaccard similarity is used for the initial ranking. Parent genres receive a reduced weight so broad tags like `rock` do not dominate specific styles. Match percentages are similarity scores, not probabilities.
