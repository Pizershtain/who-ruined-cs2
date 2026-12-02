# Local 3D replay

The full match replay starts in 2D. Both views share one timeline and one
React Query cache. If the replay is playing, it waits during a round or
view load and continues when ready. A paused replay stays paused. Returning
to 2D releases the WebGL scene and preserves the round, tick, speed and
selected player.

The spectator camera can move freely, orbit and follow a selected player,
or reconstruct a first-person view from recorded aim. The free camera
uses WASD and Q/E while the canvas has focus. J/K change the observed player
and T selects a player on the other team. In follow mode, dragging rotates
around the player and scroll or pinch changes distance. Reset camera restores
the map overview. Follow retracts against visible map surfaces. The exported
mesh lacks full Source 2 collision data, so clipping can still occur.

The original player models use shared geometry and round-specific CT/T
colors. Their walk cycles are schematic and derived from adjacent position
samples. POV uses the latest recorded yaw and pitch and an approximate
eye height. It holds the last view if position or aim is unavailable or
the player is dead. Weapon models represent known categories. The inventory
and HP shown in the HUD depend on stored evidence.

The renderer shows grenade trails and temporary effects from bound replay
data. Smoke and fire are schematic. Event markers use recorded coordinates
when available. An elimination can use the first observed dead position
when adjacent samples bracket the death. A plant, defuse or hit can use a
confirmed nearby participant sample for a schematic marker. The viewer
keeps a bomb marker on the map only when it has a recorded plant position.
Selecting a timeline mark or feed event moves the camera only
when the event has a supported location. Entity effects and HUD state are
derived from the replay tick so seeking backwards clears expired state.

After the selected full replay round is ready, the player fetches up to three
upcoming rounds in order, then the previous round if it needs fetching. It
allows one speculative request, cancels obsolete background work, and reuses
fresh results across 2D and 3D. The match cache targets five decoded rounds
and 24 MiB of estimated retained replay data. Active data is kept even when
one round exceeds that estimate. Constrained devices reduce the lookahead
and data-saver mode disables it. This cache contains replay data only.

The map asset loader and renderer own static scene resources.
`replay-actors.ts` owns the shared player and weapon geometry,
`spectator-camera.ts` owns camera behavior, and `replay-effects.ts` projects
bound replay evidence onto the scene. The clock stays in `useReplayPlayback.ts`.

## Prepare a licensed map bundle

Use a Dust2 GLB that you have permission to reproduce for this use. The project
keeps map bundles outside Git, the web build, Docker images and API uploads.
Keep the files in a private directory on the operator's host. Review
the [Source 2 Viewer format documentation](https://s2v.app/ValveResourceFormat/guides/exporting-maps.html)
when receiving an export from an authorized provider.

### Offline preparation

The importer accepts user-supplied Source 2 Viewer 21.2 glTF exports with
external buffers and textures. It prepares each map independently. It
fingerprints the scene and all referenced files, validates the optional
`.export-info.json` binding and reports any missing references. Exports
without that metadata get a content revision without a VPK association.

```powershell
npm.cmd run replay:maps:prepare -- --exports 'E:\WhoRuined-3D-Maps' --cache 'F:\Служебные файлы WRCS2\Replay-3D-cache'
```

The cache directory must already exist and stay outside the workspace.
Add `--map de_dust2` to prepare a single entry or `--texture-side 128` for
the lighter texture profile. The default profile uses textures up to
256 px. It keeps existing geometry and node transforms, deduplicates
accessors, materials, meshes and textures, then packs the existing buffers
with Meshopt. It preserves mesh boundaries for frustum culling.

The pinned export converts Source `(X, Y, Z)` to glTF `(Y, Z, X)` with a
0.0254 metres per unit scale. Imported manifests record this transform
without claiming measured checkpoints or compatibility with a particular
demo. The viewer shows the existing warning for an unverified revision.
Previously measured bundles continue to use their checkpoint checks
and exact demo bindings. [Source 2 Viewer 21.2 conversion](https://github.com/ValveResourceFormat/ValveResourceFormat/blob/b995fe6/ValveResourceFormat/IO/Gltf/GltfModelExporter.Conversion.cs)

The local source loads a single selected map. Imported GLBs have a 384 MiB
transfer ceiling and separate scene budgets for triangles, draw calls and
textures. The browser retains one verified imported binary for view
switches, while each 3D renderer frees its WebGL resources when closed.
New imports replace the map's preview pointer after the binary and recipe
revision are saved. Exact demo bindings keep priority.

The full replay can open a prepared 3D map when a saved round has
coordinates and the map lacks a 2D radar. In that case the 2D tab
displays its unavailable state.

### Prepare a measured GLB

The inventory command lists installed map archives by filename. Preparation
starts with a self-contained, authorized GLB. Keep the input and cache in
separate directories outside the repository.

```powershell
npm.cmd run replay:maps:prepare -- --game 'E:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive'
npm.cmd run replay:maps:prepare -- --input 'F:\Служебные файлы WRCS2\3d-input' --cache 'F:\Служебные файлы WRCS2\3d-cache' --map de_dust2
```

In the input directory put `<map>/map.glb` and `<map>/measurements.json`.
Repeat `--map` for several maps or omit it to prepare all map directories.
Create both directories before running the command. The preparation input is:

- `sourceRevision` — an immutable ID for the source asset revision.
- `measurement` — how and where the controls were measured. Record the source
  revision and how it was matched to the recording.
- `checkpoints` — at least four independently measured `{name, game, scene}`
  pairs. Game coordinates are Source X/Y across the floor and Z up. Scene
  coordinates are glTF metres with Y up. Use fixed landmarks identifiable in
  both sources, spanning at least two elevations. Put a distinct check point
  last. The fit uses the other points, then tests all residuals against
  0.25 m. A point close to a floor should refer to the same part of the
  landmark in both sources.
- `verifiedDemoSha256` — SHA-256 values of compatible recordings. List a demo
  only after checking its exact map revision. The map name and current game
  build alone cannot establish compatibility. With `--preview` this list
  can be empty, and the same measured calibration is still required.

The tool prints a JSON line per map with residuals in metres, source and GLB
SHA-256, byte sizes and a cache-hit flag. A cold run also reports preparation
time, estimated draw calls, triangle count and texture pixels before and
after. It publishes only a validated static GLB and demo-specific manifests
that bind exactly to its hash. Unchanged inputs reuse the prepared binary.

After an update, prepare the new export and independently measure its
checkpoints and confirm the compatible demo list. Assign a new
`sourceRevision`, rerun the command and retain old cache revisions for
historical demos. A conflicting exact binding for the same demo fails
explicitly. Rerunning with `--preview` selects that revision as the preview
for the map and preserves all exact bindings.
For comparing two variants use separate caches, adding `--original` for the
unoptimized variant.

## Local static delivery

Start the read-only asset source in one terminal. It serves the prepared
catalogue on IPv4 loopback and performs no export or optimization.

```powershell
$env:WRC_REPLAY_3D_CACHE = 'F:\Служебные файлы WRCS2\Replay-3D-cache'
npm.cmd run replay:maps:serve
```

In another terminal set the asset proxy for native Web. The existing API
remains on port 5173. Open the full replay on `http://127.0.0.1:5174`.

```powershell
$env:WRC_REPLAY_3D_SOURCE = 'http://127.0.0.1:5186'
npm.cmd run dev:web
```

The same proxy is available when serving a built frontend via Vite preview.
The Web bundle in both cases requests same-origin `/_replay-3d/` only
after selecting **3D**. The browser first looks up the exact recording
manifest. For an absent exact binding it tries the active map manifest.
An active manifest without a verified demo binding displays the revision
warning. A corrupted exact manifest fails closed. The selected GLB is
SHA-256 checked, its immutable URL is keyed by content, and the browser
keeps at most one imported binary for reuse across view switches.

## Production or private hosted replay

The default Web image responds with 404 to `/_replay-3d/`. A deployment with
distribution rights can explicitly route that path at its HTTPS ingress to
a prepared catalogue. The optional [NGINX location](../infra/replay-assets.nginx.conf.example)
assumes a private same-host asset source and an operator-provided password
file. Use the existing site's perimeter for authentication. Keep the
upstream port on loopback. Keep the catalogue directory outside the site
root, build and container images. Retain the source's MIME types and
`Content-Length`, disable response transformations on this path and avoid
the SPA fallback. The SHA-256 check requires HTTPS or localhost.

### Optimization and acceptance

CStrike documents a shared replay timeline with 2D and 3D views. CStonx
describes a privately prepared local cache and CS2 Replay Viewer uses cached
glTF. Source 2 Viewer documents export fidelity limits, including unavailable
baked lighting in map glTF exports. [CStrike 3D Replay](https://cstrike.gg/wiki/replay-3d?lang=en) ·
[CStonx guide](https://cstonx.com/en/guide/replay-3d) ·
[CS2 Replay Viewer](https://github.com/CliptionCode/CS2-Replay-Viewer) ·
[Source 2 Viewer export fidelity](https://s2v.app/ValveResourceFormat/guides/format-support)

The import uses Meshopt for geometry and bounded texture downsampling.
Node transforms and mesh boundaries stay in place for Three.js frustum
culling. Evaluate KTX2/Basis independently for per-material detail,
scene-ready time and GPU texture memory before switching the default.
[glTF Transform optimization commands](https://gltf-transform.dev/cli)

For a real asset, compare the same replay round, camera path, viewport and
device on both variants. Record time to ready with a cold cache and then with
a warm cache, rendered frame rate while playing, renderer draw calls, process
RAM and texture memory estimates. Check player feet against the measured
landmarks across elevations. Use the same verified replay coordinates at
4 Hz in each run. A public release would require separate authorization for
distribution or a private local import path. The current dev cache is private.

### Dust2 coordinate and visual audit

The audit used 48 stationary candidates from rounds 1, 11 and 20 of a saved
real replay. For 42 candidates the nearest visual surface at the exact
horizontal coordinate was within 0.25 m. All six remaining samples had a
visible surface within 0.25 m in height at a lateral offset of 0.15–0.40 m.
Nearby surfaces include crate edges, stairs, rubble, a wall trim and a
fence. The fence does not establish that the player was supported by it.

These are render-mesh intersections. A stationary sample at 4 Hz does
not prove ground contact, and the companion physics export contains brush
entities and proxy objects rather than a complete player collision world.
The replay uses stored XYZ at the marker's base. The capsule now spans
its full configured height from that origin. The offset audit leaves
the stored positions and the published Source transform intact. None of
these probes establishes a historical demo-version binding.

Valve's CT ramp reference shows a lit sky, sharp shadow boundaries and
fine surface detail. The replay close-up has flatter shading and softer
wood and stone textures. These are qualitative comparisons from different
cameras. The glTF export omits the sky, indirect lighting, reflection
probes and secondary terrain layers. The viewer has no realtime shadow
pass. It uses the exported sun direction with bounded intensity and a
neutral hemisphere fill to preserve the exported albedo. The 256 px
offline ceiling accounts for lost texture detail. The practical next step
is a per-material KTX2 texture budget and a bounded sun-shadow pass,
measured on the same camera path before activation.
[Valve's Source 2 CT ramp reference](https://cdn.fastly.steamstatic.com/apps/csgo/images/csgo_react/cs2/maps/dust2_ct_ramp_s2.jpg) ·
[Source 2 Viewer map export limits](https://s2v.app/ValveResourceFormat/guides/exporting-maps)

## Rendering limits

Three.js and its GLB loader are isolated in the lazy viewer chunk. WebGL 2
renders on playback updates, camera changes and resizes. Measured local
bundles use a maximum device-pixel ratio of 1.5 and ceilings of 96 MiB, 2,000
estimated draw calls, 1.5 million triangles and 48 million decoded texture
pixels. Imported maps use a ratio of 1 and ceilings of 384 MiB, 16,000
estimated draw calls, 12 million triangles and 64 million decoded texture
pixels. These are rejection ceilings. Measure the view on the intended
browser and GPU.

Only confirmed 3D positions are drawn. A missing frame, player or height
cannot produce an interpolated position. Roster sides come from the matching
round in the stored match report and can change between rounds. Unknown sides
use a neutral marker. Pose, animation, weapon effects and POV are outside this
viewer.

For imported maps, compare stationary positions from the intended real demo
against visible map surfaces on multiple levels. Record the tested locations
and residuals separately from the per-demo version binding. Verify visually
by switching from 2D to 3D at a known event, selecting the player, following
them, then switching back to 2D at the same tick.
