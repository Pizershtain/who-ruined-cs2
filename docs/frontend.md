# Frontend architecture and integration

**Status:** canonical frontend reference after P4 modularization. The active application is `apps/web`; historical handoff documents are indexed in [docs/README](README.md).

## Responsibilities

The frontend owns routing, interaction, accessibility, localization, responsive layout and presentation adapters. It does not parse demos, compute M2 features, calculate H3 or historical H2, select awards or infer missing events.

Server DTOs come from `@who-ruined/contracts`. A view adapter may reorganize a DTO for rendering, but it must preserve roster `teamId`, `null`, availability, coverage and typed errors.

## Product interface

The [base tokens](../apps/web/src/index.css) and [UI kit](../apps/web/src/app/kit.css) define the palette, focus ring, surfaces and type scale. Use the bundled Montserrat for headings, Inter for prose and JetBrains Mono for aligned measurements. Use amber for primary actions and selection, roster colours for team identity and labelled status colours for availability.

- Use `.button.primary` for the main action, `.secondary` for alternatives, `.ghost` for low-emphasis actions such as showing a password, and `.destructive` for removing a binding. Icon-only controls need accessible names. Use `Disclosure` for inline details and `Sheet` for modal content. A loading placeholder occupies the same region as the result. Transfers use XHR progress and jobs use their reported stage.
- The sticky header groups navigation and account controls behind one disclosure below 56rem. The language control stays visible. Both controls support keyboard operation, Escape and focus return. Position overlays with logical insets and keep translated labels wrappable.
- The [map artwork adapter](../apps/web/src/shared/map-art.ts) selects a background, thumbnail or icon from files catalogued by Vite under `public/who-ruined/maps`. Report headers choose one of the map’s full-size views on entry. Reuse it across filters. Unknown maps keep their supplied name and a neutral fallback. The [artwork inventory](map-art-sources.json) records dimensions, source URLs and SHA-256 for 210 backgrounds and 51 covers. Replay uses its own version-bound [radar catalogue](../scripts/radar-catalog.json).
- Report navigation uses stable section IDs for deep links. Wide screens show side markers when the gutter fits them. The match report also has an opening strip. The [view switcher](../apps/web/src/features/match-report/ReportView.tsx) starts on the full report. Four cyclic sections retain independent side filters, the selected player and the chosen round. The compact navigation supports arrow keys, Home and End.
- [Sharing](../apps/web/src/shared/ui/ShareButton.tsx) captures the selected block locally as a PNG. Its heading includes the map and score or the public nickname. Keep private settings outside the capture and mark controls with `data-share-exclude`. A browser without native file sharing can download the image.
- VK, [Telegram](https://core.telegram.org/widgets/share), native link sharing and clipboard use the same [public target](../apps/web/src/shared/ui/share-material.ts). Only section-specific state travels with the link. The `share` query field survives clients that strip fragments and `hl` chooses the preview language. A dashboard link opens the public player history with the selected filters. It reflects current data and never grants access to the sender's account. No PNG or screenshot is sent to a social network by the link buttons.
- [Open Graph](https://ogp.me/) previews require the Web server. Vite development and preview use the same [HTML renderer](../apps/web/src/shared/ui/share-preview.ts) as the [Web nginx adapter](../infra/docker/share.js). Rebuild Web to deploy the adapter, generated labels and map catalog. The stock Web image loads its bundled njs module and checks the configuration with `nginx -t`. A static copy of `dist` alone only supplies default metadata. The trusted edge must supply the public scheme and host. Configure HTTPS at that boundary for a public site.
- For a shared page Web reads only anonymous public match or profile data through the gateway. The profile uses the latest map cover like its header, or the selected map in filtered analytics. An unknown map has no invented image. If metadata lookup fails or the DTO exceeds 8 MiB, Web still serves the SPA. External unfurling requires a publicly reachable page and image. Test an uncached link in each service before release.
- The [walkthrough](../apps/web/src/shared/ui/AnalysisSteps.tsx) follows document scrolling through four illustrated chapters. Tabs, keyboard navigation and horizontal swipes can jump to a chapter. Reduced motion disables the panorama effects. Keep those sample figures separate from report data.

## Module layout

~~~text
src/
  app/                 providers, router, shell and route error boundary
  pages/               thin route composition
  features/
    auth/
    player-profile/
    upload-demo/
    match-report/
    player-report/
    participation-rating/
    rating-explanation/
    important-moments/
    match-replay/
  entities/match/      shared match view model and adapters
  shared/
    api/                HTTP transport only
    i18n/               locale runtime, switcher, tooling and 37 locales
    lib/                generic hooks/utilities
    ui/                 reusable visual primitives and states
  preview/             dev/demo-only synthetic scenarios
~~~

Feature public APIs are their `index.ts` files. Cross-feature imports should use those entry points or a deliberately shared entity/UI primitive, not another feature's internal file.

Thin pages compose capabilities:

- `MatchPage`: match report, active rating/awards and replay.
- `PlayerPage`: player report, rating explanation, important moments and replay links.
- `HomePage`/`JobPage`: upload and processing state.

## Routes

| Route | Purpose |
| --- | --- |
| `/` | landing |
| `/analyze` | demo upload and recent matches |
| `/jobs/:jobId` | queued/processing/completed job |
| `/matches/:matchId` | match report, rating and replay |
| `/matches/:matchId/replay` | full 2D and 3D viewer with direct round, tick and player links |
| `/matches/:matchId/players/:playerId` | player report and explanation |
| `/players/:steamId` | persistent player profile and paginated match history |
| `/register` | account creation with an optional manual SteamID64 and immediate sign-in |
| `/profile` | signed-in player's profile, match history and account settings |
| `/profile/analytics` | personal analytics, match selection, filters and period comparison |
| `/login` | local password sign-in |
| `/about` | product/method overview |
| `/preview/:scenario?` | development or demo-build synthetic states only |

Normal builds use browser history. The self-contained demo build uses hash routing and does not call the API.

## Data access

`shared/api/transport.ts` owns fetch/error envelope handling. Each feature owns:

- endpoint-specific API parsing;
- React Query keys and hooks;
- DTO-to-view mapping where needed;
- loading/error/empty rendering for its capability.

Query keys are centralized per capability and tested for invalidation compatibility. React Query retries once and does not refetch merely because the browser window regains focus.

Vite proxies same-origin `/api` requests to `API_URL` and removes the development Origin header. Direct API clients still obey the configured CORS allow-list.

The analytics response can include [player-splits@1](../packages/features/src/player-splits.ts) alongside existing player fields. Worker publishes the cumulative points and T/CT measurements inside the canonical result. API reads those rows, with a compatibility projection for older stored facts. The roster defines team membership and the round defines the side. Older responses without the extension remain valid. Missing or incompatible evidence leaves the relevant view unavailable. The UI displays cumulative timeline rows from the response without recomputing ADR or awards.

## Rating and explanation

The match and player pages accept the stored H2 and H3 rating and explanation contracts. H2 reports contain six families. H3 adds round impact with independent coverage. The player page displays the supplied reconstruction, observed and withheld rounds, and links to the recorded rounds and events. A missing contribution displays as unavailable, and a measured zero displays as zero.

The match report lists persisted EVP awards. The player radar displays seven of the eight supplied axes, with raw values, comparison pools and evidence. Geometry comes from the radar DTO. Award highlights use the supplied attributions. See [H3 response formats](h3-frontend-handoff.md).

`important-moments` renders the backend's deterministic multikill/trade selection. Internal event codes, anchor IDs and diagnostic field names are not user-facing labels.

## Replay

`match-replay` loads replay metadata first and the selected round separately. Playback/interpolation/geometry are UI concerns; event and position facts come from the versioned replay DTO.

Playback starts paused. Position interpolation and short aim transitions remain enabled with `prefers-reduced-motion` because they convey replay movement. A player appears only once their first recorded position is reached. Hovering a visible marker shows its nickname. Clicking the marker or using the roster or player selector highlights that player.

In the full viewer, Space toggles playback and Left/Right seek by five seconds outside interactive controls. The 2D event log lists the round's recorded events and marks the latest reached entry. The opening duel seeks the elimination tick. Missing calibration only disables the spatial view. The shared [C4 history](../apps/web/src/features/match-replay/bomb-history.ts) supplies both renderers, compact playback and HUD. A conflicting end closes the marker without asserting the outcome. Player logs use match ticks even when playback is unavailable. The bomb indicator uses recorded events and only shows time remaining when the explosion tick is known. The compact viewer stays available in round details and important moments.

The client requests replay metadata version 2, loads the selected map's real radar image, and offers altitude layers when supplied. Failed image loads have a retry action; no player markers are shown over an absent or invented map. See [map assets, updates and Workshop extension](replay-maps.md) for the catalogue workflow and version limitations.

The component handles:

- unavailable/corrupt replay independently of the match report;
- round selection and deterministic playback;
- missing map geometry/assets;
- responsive canvas sizing and reduced motion;
- keyboard-operable controls and localized labels.

The browser does not reopen the demo or synthesize unseen player positions.

## Upload and job progress

The [transfer queue](../apps/web/src/features/upload-demo/upload-queue.ts) accepts up to three unpacked .dem files of up to 512 MiB each. Each transfer has independent validation, cancellation and retry. Only server-issued receipt IDs and an interruption flag persist in session storage. The [link import form](demo-import.md) submits up to three links to Core and stores a separate batch ID in the tab. Each recording receives a status and, on acceptance, a normal job or report link.

XHR transfer events supply upload percentages. After acceptance, the UI shows the reported job stage.

Cancellation stops the local transfer; it does not claim to cancel an already accepted server job. A refresh restores state from `GET /jobs/:id`.

`RESULT_READY` opens the saved report directly and shows a reuse notice. `ANALYSIS_IN_PROGRESS` opens the existing job. New and legacy responses poll the returned job normally. An explicit recovery conflict may link to the identified match for the operator.

## Account and persistent player profiles

Use the Docker Gateway at `http://127.0.0.1:5173` for same-origin Auth, Profiles and Core. The access JWT lives in memory. The browser sends the HttpOnly refresh cookie. Web Locks serialize cookie writes across tabs, and tabs share only non-sensitive coordination state. If a refresh outcome is uncertain, a fresh password login can establish a new session. Browsers without Web Locks use manual password sign-in and skip automatic rotation. [Auth integration](auth-frontend-handoff.md)

Persistent profiles use the validated SteamID64 and the supplied aggregate, revision string, freshness state and history cursor. They render H3 families per policy, awards and seven radar axes using the existing normalization caps. A retained summary remains visible during synchronization or a refresh failure. [Profiles integration](profiles-aggregation-frontend-handoff.md)

Successful sign-in opens `/profile`. The same player page renders public and personal routes. The personal route loads the current account's manual SteamID and in-game nickname from Auth. The user can edit the setting on About me if Profiles is unavailable.

The personal profile links to [player analytics](../apps/web/src/features/player-profile/analytics/README.md) at `/profile/analytics`. That route loads on demand outside standalone demo mode. It uses the current account's binding, redirects guests to sign-in and sends unlinked users to the About me tab.

Bookmarks with `?tab=stats`, `?tab=matches` or `?tab=about` open the corresponding section. History loads in pages of 20. CT and T use the saved Profiles aggregate or all matching published history rows for a filtered selection. They issue no per-match analytics requests. The explicit comparison windows of 10 and 20 remain available. Match ratings and awards retain their original scope.

## Publication consistency

The match GET supplies an opaque `X-Match-Publication`. Dependent DTOs must return the same value and their React Query keys include it. A mismatch refreshes the matching parent query. Replay additionally checks its own revision and round binding. A failed refresh can retain data only under the same key. The participation response supplies awards, rating and exposure. Its rating-specific analytics cannot replace missing M2. PARTIAL results retain factual statistics without ranking.

Saved job receipts are resolved directly by job ID and checked against the match ID even after the match leaves Recent. RESULT_READY denotes reusability. The actual job supplies the terminal status, including PARTIAL. Steam share codes and launch URIs show the file fallback. Direct replay URLs use server-side import.

## Errors and retained data

Machine error codes map to localized messages in `shared/messages.ts`. Unknown codes receive a generic message, while the original backend diagnostic is clearly labeled and not translated.

A background refresh error must not hide already-rendered successful data. Loading, empty, offline, retry and partial states reuse primitives from `shared/ui`.

## Localization

The WRC Locale Kit is in `shared/i18n`:

- 37 supported languages in `locale-catalog.ts`;
- English fallback and `translation` common namespace;
- page namespaces `home`, `job`, `match`, `player`, `about`; `preview` for synthetic examples;
- browser-language detection unless a manual preference marker exists;
- JSON resources loaded by URL on demand;
- self-name/code search, keyboard navigation and RTL in `LanguageSwitcher.tsx`.

All user-facing text, aria labels, errors and empty states use static `react-i18next` keys. Nicknames, SteamIDs, map names and raw backend diagnostics are not translated.

Use the repository workflow:

~~~powershell
npm.cmd run gettext
npm.cmd run i18n:sync
# translate tasks manually using shared/i18n/prompt.md
npm.cmd run i18n:sync
npm.cmd run i18n:check
~~~

Do not use acknowledgement to hide an unreviewed translation.

## Accessibility and responsive behavior

Roster tables and the compact layout use the same validated metric and sorting state. Shared scoreboard URLs preserve `scoreScope`, `scoreSort` and `scoreDir`. Multiple or unsupported values are ignored.

The upload workspace keeps the file picker near the page heading, followed by recent matches. Decorative landing-page sizing does not apply to this route.

Interactive controls must remain keyboard reachable, visibly focused and correctly labeled. Layouts must tolerate long localized labels and narrow intermediate widths, not only named device breakpoints. Arabic is right-to-left; identifiers and numeric data can keep their appropriate direction.

Animations, skeletons, replay playback decorations and reveals must respect `prefers-reduced-motion`. Color use must preserve the project contrast gate.

## Preview and tests

Preview routes exist only in Vite development or the demo build. They include loading, error, partial and unavailable states and make no API claims. Synthetic preview data is labeled synthetic.

Targeted frontend checks:

~~~powershell
npm.cmd --prefix apps/web run test
npm.cmd --prefix apps/web run typecheck
npm.cmd run i18n:check
npm.cmd run design:contrast
~~~

Use browser checks for representative narrow/intermediate/wide widths, Arabic RTL, keyboard flow and reduced motion when the touched UI creates that risk.

## Removed compatibility paths

The former root `api.ts`, component/hook/analytics/player/replay trees and `shared/upload.ts` were removed after their consumers migrated. Active code must continue to use `app/`, `features/`, `entities/` and `shared/`; the architecture gate rejects package-entrypoint bypasses and upper-layer imports. See the [compatibility adapter audit](compatibility-adapters.md) for the retained serialized and package-level compatibility surface.
