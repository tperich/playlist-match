var PlaylistMatchSpotify = (function () {
  function track(item) {
    if (!/^spotify:track:[a-zA-Z0-9]+$/.test(item?.uri) || !item.name) return null;
    const album = item.album?.uri || item.metadata?.album_uri;
    const date = item.album?.year ?? item.album?.date?.year ?? item.album?.date?.isoString ?? item.album?.releaseDate?.isoString ?? item.album?.releaseDate ??
      item.album?.release_date ?? item.releaseDate?.isoString ?? item.releaseDate ?? item.metadata?.album_year;
    const year = Number(String(date ?? "").match(/^(\d{4})(?:-|$)/)?.[1]);
    return {
      uri: item.uri,
      ...(/^spotify:album:[A-Za-z0-9]+$/.test(album) ? { albumUri: album } : {}),
      ...(year >= 1000 && year <= 2999 ? { year } : {}),
      title: item.name,
      artistUri: item.artists?.[0]?.uri,
      artistUris: [...new Set((item.artists || []).map(artist => artist?.uri)
        .filter(uri => /^spotify:artist:[a-zA-Z0-9]+$/.test(uri)))],
      artists: (item.artists || []).map(artist => artist?.name).filter(Boolean)
    };
  }

  function create(client) {
    function accountId() {
      const namespace = client?.Platform?.LocalStorageAPI?.namespace;
      return typeof namespace === "string" && namespace.trim() ? namespace : null;
    }

    function currentTrack() {
      if (!client?.Player) throw new Error("Spicetify Player is unavailable. Try refreshing.");
      return track(client.Player.data?.item);
    }

    async function playlists() {
      const root = client?.Platform?.RootlistAPI;
      if (!root?.getContents) throw new Error("Spicetify RootlistAPI is unavailable.");
      const found = new Map();
      function visit(folder) {
        if (!Array.isArray(folder?.items)) throw new Error("Unexpected Spotify folder response.");
        for (const item of folder.items) {
          if (item?.type === "folder") visit(item);
          else if (/^spotify:playlist:[a-zA-Z0-9]+$/.test(item?.uri) &&
                   (item.isOwnedBySelf || item.canAdd || item.canAddTo || item.canEditItems)) {
            const playlist = { uri: item.uri, name: item.name || item.uri };
            if (Number.isSafeInteger(item.trackCount) && item.trackCount >= 0) playlist.count = item.trackCount;
            found.set(item.uri, playlist);
          }
        }
      }
      visit(await root.getContents());
      return [...found.values()];
    }

    async function playlistSize(uri) {
      // Rootlist omits counts on some clients. Request just one row for the total.
      const page = await client.Platform.PlaylistAPI.getContents(uri, { offset: 0, limit: 1 });
      if (!Number.isSafeInteger(page?.totalLength) || page.totalLength < 0) {
        throw Error("Spotify did not supply a playlist size.");
      }
      return page.totalLength;
    }

    async function tracks(uri, signal) {
      const api = client?.Platform?.PlaylistAPI;
      if (!api?.getContents) throw new Error("Spicetify PlaylistAPI is unavailable.");
      // Some Spotify clients echo zero for every page. Only accept an
      // ambiguous offset if the returned rows demonstrate forward progress.
      function pageError(offset, detail) {
        const error = new Error("Unexpected playlist page at entry " + (offset + 1) + ": " + detail);
        error.code = "PLAYLIST_PAGE";
        return error;
      }

      function number(value) {
        if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
        return Number.isSafeInteger(value) && value >= 0 ? value : null;
      }

      async function scan() {
        let offset = 0;
        let total;
        const unique = new Map();
        const pages = new Set();
        do {
          signal?.throwIfAborted();
          const page = await api.getContents(uri, { offset, limit: 50 });
          signal?.throwIfAborted();
          const items = page?.items;
          if (!Array.isArray(items)) throw pageError(offset, "missing items.");
          const reported = page.offset == null ? null : number(page.offset);
          if (page.offset != null && reported !== 0 && reported !== offset) {
            throw pageError(offset, "Spotify reported offset " + (reported ?? "unknown") + ".");
          }
          const length = number(page.totalLength);
          if (length === null || length < offset + items.length) {
            throw pageError(offset, "invalid total for " + items.length + " returned entries.");
          }
          if (total !== undefined && total !== length) throw pageError(offset, "playlist size changed during scan.");
          total = length;
          if (!items.length && offset < total) throw pageError(offset, "incomplete playlist (" + offset + " of " + total + ").");
          const signature = JSON.stringify(items.map(row => [row?.uid, row?.uri]));
          if (reported !== offset && pages.has(signature)) throw pageError(offset, "Spotify repeated a previous page.");
          pages.add(signature);
          for (const row of items) {
            const song = track(row);
            if (song) unique.set(song.uri, song);
          }
          offset += items.length;
        } while (offset < total);
        return { tracks: [...unique.values()], total };
      }

      try {
        return await scan();
      } catch (error) {
        signal?.throwIfAborted();
        if (error.code !== "PLAYLIST_PAGE") throw error;
        // Start from zero once so a concurrent edit cannot splice two snapshots.
        return scan();
      }
    }

    function watchTrack(update) {
      const player = client?.Player;
      const changed = () => update(currentTrack());
      player?.addEventListener?.("songchange", changed);
      return () => player?.removeEventListener?.("songchange", changed);
    }

    function openPlaylist(uri) {
      client.Platform.History.push("/playlist/" + uri.split(":")[2]);
    }

    return { accountId, currentTrack, playlists, playlistSize, tracks, watchTrack, openPlaylist };
  }
  return { create };
})();

if (typeof module !== "undefined" && module.exports) module.exports = PlaylistMatchSpotify;
