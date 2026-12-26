# Replay map assets

The replay uses real CS2 radar textures, not a hand-drawn approximation. Images are downloaded during asset preparation, served by the web app, and loaded by the browser only for the selected map/level. No upload or report GET downloads game content.

## Catalogue and coordinates

- `scripts/radar-catalog.json` pins the active source commit.
- `scripts/sync-radar-assets.mjs` downloads the catalogue, radar images and overview files from [CS2 Map Icons](https://github.com/MurkyYT/cs2-map-icons). Images and overview data belong to Valve Corporation.
- `apps/web/public/maps/<revision>/manifest.json` records each image's source URL, SHA-256, dimensions, byte length, calibration and floor intervals. The directory is immutable: changing bytes under the same revision fails.
- `apps/core/api/src/application/replay-map-catalog.generated.ts` is the activated registry. `replay-maps.ts` resolves exact map names and rejects conflicts with a stored calibration. Unknown names are not matched by substring or guessed Workshop basenames.
- The active public revision has 24 maps and 29 radar images, including Cobblestone (`de_cbble`). An optional private catalogue can also supply Pool Day from its original VPK. See [private replay graphics](replay-graphics-handoff.md). Maps without a usable image/overview pair and segmented training maps remain unsupported; the manifest lists exclusions. This is not a claim to support every Workshop map.

Most active overviews use a 1024-unit coordinate grid, including several 2048 px textures. The verified Debris and Eldorado overviews use a 2048-unit grid. Their original spawn locations for both teams and bombsite landmarks align with that scale. Activation binds each exception to the hashes of its overview and image in `scripts/radar-catalog.json`. A changed resource pair needs a new check. The UI uses the activated coordinate dimensions and displays the full image. The north-up texture retains its orientation. Multi-level maps use half-open altitude ranges `[minZ, maxZ)`. Unknown heights remain unassigned. Floors are numbered from bottom to top.

The source snapshot is **not a verified demo map build**. A map name alone cannot identify a historical layout. The UI explicitly states this limitation; no matching version is inferred from upload time. Existing stored transforms that conflict with the catalogue fail closed.

## Update and rollback on Windows

Check for a source revision without changing application files:

~~~powershell
npm.cmd run maps:check
~~~

Stage an explicitly selected full commit (replace `COMMIT` with the 40-character SHA printed by the check):

~~~powershell
npm.cmd run maps:sync -- --revision COMMIT
~~~

Without arguments, `maps:sync` verifies/downloads the currently pinned revision. It never switches the active catalogue. Staging validates image dimensions and overview transforms, limits downloads, and rejects ambiguous filenames or missing floor images. A failed staging operation leaves the active catalogue alone; rerun it to finish the immutable directory.

Review the staged manifest, compare origins/scales/floors against the active revision, and visually verify the changed maps. Then activate:

~~~powershell
npm.cmd run maps:activate -- COMMIT
~~~

Activation builds the contracts, validates every calibration and checks each image's SHA-256, size and dimensions before replacing the generated registry. Rebuild/deploy API and web together; serve the new assets before switching API traffic. Retain previous asset directories so already-open reports can finish loading their selected revision. Rollback uses the same activation command with the previous commit, followed by rebuild/deployment. This switches the default catalogue, not the immutable replay artifacts.

The checker can run in CI or an owner-managed schedule; automatic activation is deliberately separate. An upstream commit may concern unrelated thumbnails, so `updateAvailable` means a new source revision, not necessarily changed geometry. No schedule is installed by these scripts.

## HTTP and artifact compatibility

The public full viewer is at `/matches/:matchId/replay`. A link can include
`?round=ROUND_ID&tick=TICK&player=PLAYER_ID`. It validates the round and player
against replay metadata and the requested tick against the loaded round.
Both viewers start at the recorded freeze end when it lies inside the round.
They use the original round start when the freeze boundary is absent or invalid.
Valid event links start up to five seconds before the supplied tick, bounded by
the visible start. The report keeps the compact viewer and its full-viewer links.

The full viewer and the viewers embedded in rounds and highlights share the
same kill feed, equipment, trajectories and tactical cues. The feed uses stored
kills, plants and defuses for the selected round.
It shows as many entries as fit in the space beside the map, with a bounded
area below the player controls on mobile. New entries push out the oldest
visible entries. Seeking rebuilds the feed history at the current tick.
Optional timestamps use the visible start as zero. Only the selected round's
coordinate artifact is fetched.

Full and compact 2D replay draw all player markers with in-bounds XY coordinates
over the active floor, including players whose height is unknown. Switching
floors changes the background and floor-specific effects. The previous floor
stays visible until its replacement loads. Overlapping portraits share one
layout pass, with lines to their original projected positions.

The viewer reads tactical events from the cached normalized match report.
It checks match ID, file SHA, tick rate, and round boundaries against the replay
before accepting recorded HE, flash, smoke, fire start/end and bomb explosion
events. With coordinates it draws a brief local cue. A verified blind duration
drives an independent countdown ring on the affected player's marker. HP fills
the marker from the bottom when a sample or a recorded remaining-HP update is
available. An unknown HP uses a dim marker with an inset outline.

When the visual supplement is available, the viewer shows sampled equipment
above the players.
The active item is white and carried items are muted. The silhouettes come from
[Game-icons.net](https://game-icons.net) under CC BY 3.0, with [asset credits](../apps/web/public/replay-icon-credits.txt).
Models without a dedicated silhouette use the corresponding equipment category
when known. On small or crowded maps the chip can show fewer items or move
nearby with a line back to the player. The canvas follows measured
projectile points, drops segments that cross radar layers, and fades each
segment over three replay seconds. Smoke, fire and decoy effects have recorded
centers and start/end ticks. The smoke cloud and fire silhouette are schematic.
Color on a marker follows the visual overlay and does not prove a hit. Reduced
motion keeps the countdown and cues, with a fixed flash radius, static flame
shape and no animated decoy sparks. Text cues remain separate from the kill
feed.

- `GET /api/v1/matches/:id/replay` and `?version=1` retain `m4.7-replay-metadata@1` and its Dust2-only behavior.
- `?version=2` returns `m4.7-replay-metadata@2` with map-specific calibration, local immutable image URLs and altitude layers. Other versions, duplicate parameters and unknown query keys are rejected.
- The frontend accepts both DTO versions and requests version 2. A v1 response without usable images is shown as unavailable rather than drawing a fake radar.
- Stored `m4.7-replay-index@1` and `m4.7-replay-round@1` schemas, paths and fingerprints are unchanged. Existing non-Dust2 coordinates remain playable without reopening the demo. An absent index remains unavailable.
- `GET /api/v1/matches/:id/replay/rounds/:roundId` defaults to `m4.7-replay-round@1` and returns the stored round. With `?version=2`, the API overlays the canonical feed and projects smoke, fire and decoy from the stored match's accepted grenade lifecycles. The shared player projection supplies flash exposure, HP, life and equipment evidence to 2D, 3D and the HUD. Round sides come from the canonical round's roster-based team IDs.
- The worker writes one bounded `replay-visuals@2` per round when it has loadout or trajectory samples. The base rounds and that single supplement share the per-attempt compressed byte budget. The index's `totalCompressedBytes` counts the base round payloads. Supplements have their own fingerprint and bind to the compressed round SHA. The API prefers @2 and tries @1 only when @2 is missing. A damaged supplement cannot override a verified base or canonical history.
- Canonical effect boundaries take precedence when a historical observation matches an individual lifecycle. With entity IDs on both sides, the IDs must agree and the starts must coincide or fall within the other observed window. If either source lacks an ID, the start tick and all three coordinates must agree. Independent observations survive even when other effects have the same kind. If one observation could describe several canonical lifecycles, each canonical effect remains visible and the historical copy is omitted. End events beyond the viewport retain their actual tick in `continuingEffects[].observedEndTick`. A `null` end is unknown. `activeThroughTick` limits the display independently of expiry. Playback uses the stored round window and the recorded player frames. If the supplement is missing, the API can still show canonical effects at their known locations. Equipment samples and projectile tracks require their own observations.
- PARSE and REPARSE use distinct revision roots based on the worker lease token. The committed match binds the reader to that revision, and metadata v2 passes it through to the shared player cache. Rounds without a legacy revision still use the original root. A retry can leave files in an unreferenced revision. Existing match deletion removes the match's replay directory, including old revisions. GET requests only read saved data.

Compatibility owner is the replay API. Keep v1 until external clients have migrated, then remove it only with an explicitly announced API compatibility change. Deploy the updated API and worker to enable the optional visual supplement on new analyses. No database migration is required.

For explicitly authorized sample backfill, give the worker tool the original
demo and set `DATA_DIR` and `DATABASE_URL` to the matching environment. It verifies
the demo SHA-256 and stored replay bindings, then fills missing supplements
for the committed revision within the remaining budget. A valid historical
supplement is left in place. Paired canonical effects and an observed
freeze-end inventory are available from stored data without backfill.

~~~powershell
pnpm.cmd --filter @who-ruined/worker replay-visuals:backfill '--demo=F:\CS2 Demos\original.dem'
~~~

## Future Workshop source

Keep source acquisition outside `ReplayQueries` and `ReplayCanvas`. A future background asset job can produce the same manifest/calibration/layer structure; the frontend already consumes URLs and transforms from the DTO rather than a hardcoded map list. `resolveReplayRadar` is the existing resolution point to extend once a persistent asset registry is justified.

Required before enabling Workshop downloads:

1. Preserve a proven Workshop item ID and, when available, package/version identity at the parser-adapter boundary. Current normalized data only carries `map_name`. A Steam URL supplied by an owner is a separate explicit source, not evidence extracted from a demo.
2. Deduplicate bounded download/extraction jobs by item ID and content version/hash; verify the Steam app ID. Download using Steam UGC, then extract only radar textures and overview metadata from the package. Do not run the map or its scripts. See [Steam UGC](https://partner.steamgames.com/doc/api/isteamugc#DownloadItem) and [Source2Viewer CLI](https://s2v.app/ValveResourceFormat/guides/command-line.html).
3. Publish a validated immutable asset bundle, then bind the selected bundle to the match via a versioned artifact/registry record. Add contract fixtures and a compatibility plan for this new persisted binding. Never replace a historical match's map silently when Workshop updates.
4. Return explicit pending/unavailable/ambiguous-version states. Missing IDs, inaccessible/deleted/private packages, missing radars and unverified historical versions must remain distinguishable. A private tournament package needs an explicit owner import path.

There is no Steam session, automatic Workshop downloader, arbitrary remote URL fetch or generated map-geometry fallback in the current implementation.
