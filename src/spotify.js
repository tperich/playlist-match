var PlaylistMatchSpotify = (function () {
  function track(item) {
    if (!/^spotify:track:[a-zA-Z0-9]+$/.test(item?.uri) || !item.name) return null;
    return {
      uri: item.uri,
      title: item.name,
      artistUri: item.artists?.[0]?.uri,
      artists: (item.artists || []).map(artist => artist.name).filter(Boolean)
    };
  }

  function create(client) {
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
            found.set(item.uri, { uri: item.uri, name: item.name || item.uri });
          }
        }
      }
      visit(await root.getContents());
      return [...found.values()];
    }

    async function tracks(uri, signal) {
      const api = client?.Platform?.PlaylistAPI;
      if (!api?.getContents) throw new Error("Spicetify PlaylistAPI is unavailable.");
      let offset = 0;
      const unique = new Map();
      while (true) {
        signal?.throwIfAborted();
        const page = await api.getContents(uri, { offset, limit: 50 });
        signal?.throwIfAborted();
        if (!Array.isArray(page?.items) || page.offset !== offset ||
            !Number.isSafeInteger(page.totalLength) || page.totalLength < offset + page.items.length) {
          throw new Error("Unexpected playlist page. Refresh the library and retry.");
        }
        for (const row of page.items) {
          const song = track(row);
          if (song) unique.set(song.uri, song);
        }
        offset += page.items.length;
        if (offset === page.totalLength) return { tracks: [...unique.values()], total: offset };
        if (!page.items.length) throw new Error("Spotify returned an incomplete playlist.");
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

    return { currentTrack, playlists, tracks, watchTrack, openPlaylist };
  }
  return { create };
})();

if (typeof module !== "undefined" && module.exports) module.exports = PlaylistMatchSpotify;
