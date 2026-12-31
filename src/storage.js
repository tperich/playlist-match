var PlaylistMatchStorage = (function () {
  // Structured cloning preserves nested Maps and shared rows without serializing
  // a large library into the limited localStorage space used by genre lookups.
  async function transaction(account, mode, operation) {
    if (!account) throw Error("Spotify account unavailable");
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open("playlistmatch", 1);
      let blocked = false;
      open.onblocked = () => {
        blocked = true;
        reject(Error("Close other PlaylistMatch instances and retry."));
      };
      open.onupgradeneeded = () => open.result.createObjectStore("profiles");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => blocked ? open.result.close() : resolve(open.result);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("profiles", mode);
        tx.onabort = () => reject(tx.error || Error("Profile storage interrupted"));
        const request = operation(tx.objectStore("profiles"));
        tx.oncomplete = () => resolve(request.result);
      });
    } finally {
      db.close();
    }
  }

  function restore(snapshot, playlists) {
    const profiles = new Map();
    if (snapshot?.version !== 1 || !(snapshot.profiles instanceof Map) ||
        !Number.isFinite(snapshot.savedAt)) return { profiles };
    for (const { uri } of playlists) {
      const rows = snapshot.profiles.get(uri);
      if (!(rows instanceof Map)) continue;
      const valid = [...rows].every(([id, row]) =>
        typeof id === "string" && Array.isArray(row?.genres) &&
        (row.provenance === undefined || (Array.isArray(row.provenance) &&
          row.provenance.every(record => typeof record?.provider === "string" &&
            ["hit", "miss", "error"].includes(record.status)))) &&
        (row.albumUri === undefined || (typeof row.albumUri === "string" && /^spotify:album:[a-zA-Z0-9]+$/.test(row.albumUri))) &&
        (row.year === undefined || (Number.isInteger(row.year) && row.year >= 1000 && row.year <= 2999)) &&
        (row.artistUris === undefined || (Array.isArray(row.artistUris) &&
          row.artistUris.every(uri => typeof uri === "string" && /^spotify:artist:[a-zA-Z0-9]+$/.test(uri)))) &&
        row.genres.every(tag => typeof tag?.name === "string" && Number.isFinite(tag.weight)) &&
        (!row.song || (typeof row.song.title === "string" && Array.isArray(row.song.artists))));
      if (valid) profiles.set(uri, rows);
    }
    return { profiles, savedAt: profiles.size ? snapshot.savedAt : null };
  }

  async function load(account, playlists) {
    const snapshot = await transaction(account, "readonly", store => store.get(account));
    return restore(snapshot, playlists);
  }

  async function save(account, profiles) {
    const savedAt = Date.now();
    await transaction(account, "readwrite", store => store.put({ version: 1, savedAt, profiles }, account));
    return savedAt;
  }

  async function clear(account) {
    await transaction(account, "readwrite", store => store.delete(account));
  }

  return { load, save, clear, restore };
})();

if (typeof module !== "undefined" && module.exports) module.exports = PlaylistMatchStorage;
