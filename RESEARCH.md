# Metadata provider decisions

The default baseline runs locally. Compare providers on identical held-out recordings before enabling them. Measure unique, reliable matches, usable neighbors in the candidate library and recommendation metrics separately. Never substitute zero for an unknown signal or treat a tag as a verified genre.

## ListenBrainz

The [Labs directory](https://labs.api.listenbrainz.org/) exposes [recording search](https://labs.api.listenbrainz.org/recording-search), [artist similarity](https://labs.api.listenbrainz.org/similar-artists), [recording similarity](https://labs.api.listenbrainz.org/similar-recordings) and [bulk tags](https://labs.api.listenbrainz.org/bulk-tag-lookup). Research probes returned HTTP 200 without tokens, JSON arrays and wildcard origin headers. The preflight advertised Content-Type only. Spicetify CSP and in-client access remain unverified. No stable Labs quota was confirmed. Use serial pacing, honor Retry-After and stop on throttling. The [core API](https://listenbrainz.readthedocs.io/en/latest/users/api/index.html) has separate rate-limit headers and its [batch metadata endpoint](https://listenbrainz.readthedocs.io/en/latest/users/api/metadata.html) required authentication in testing.

Recording search uses artist and title. Reject ambiguous results, wrong versions and name collisions before treating a recording MBID as evidence. Lookup by recording MBID supplies artist-credit MBIDs. Similarity calls take an MBID and algorithm and return neighbor IDs, reference IDs and scores. Bulk tags support comma-separated recording IDs with source, tag and count. Artist and release tags must remain distinct from recording tags. Spotify ID lookup from MBID runs in the opposite direction to the mapping needed here. Some valid searches returned empty neighbor lists. Keep Labs off until it improves held-out recommendations and works in the Spotify client.

## Other options

- [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API) supports release, artist and recording genres. A public probe returned 503. Respect its identifying User-Agent and one request per second policy. Chromium can [strip that header](https://developer.mozilla.org/en-US/docs/Glossary/Forbidden_request_header). The existing adapter remains disabled.
- Spotify playlist and player rows provide credits and sometimes album IDs or dates. Measure actual coverage per client. Avoid a separate request per song for dates.
- Wikidata is optional. The local baseline needs no tags. A track miss can fall back to the first artist. Missing IDs and missing tags remain distinct.
- Tag providers implement id, cacheKey and lookup with an abort signal. Optional lookupMany groups pending lookups for providers supporting ordered batches. Each identity has its own expiration and failure outcome. Persist provenance and retain local results after enrichment errors. Test external alternatives on a separate validation sample before changing default weights.
