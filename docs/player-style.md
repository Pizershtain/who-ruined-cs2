# Player Style measurements

PLAYER-STYLE-03 extends the 263 definitions from PLAYER-STYLE-02A to 277. The [role classifier](player-roles.md) uses the [measurement matrix](player-role-matrix.md) during normal match processing. The stat block is a factual read model for the match page, Player Style and Profiles. Ratings and awards retain their own selection policies.

## Formation and storage

```mermaid
flowchart LR
  A[Parser and recovery] --> B[Canonical event history]
  B --> C[Shared participation and round facts]
  C --> D[M2 and prepared observations]
  C --> E[Player Style and match measurements]
  D --> F[Immutable canonical result]
  E --> R[Roles by MATCH, T and CT]
  R --> F
  E --> F
  F --> G[Adaptive candidate selection]
  F --> H[Match API]
  F --> I[Profiles publication feed]
```

The Worker prepares participation, live death order and attribution, trades, KAST and the HP ledger once and shares that preparation across the base M2, expanded registry and published profile measurements. It also collects active-weapon and positional observations during the existing Replay round pass. Per-round observations can be sliced into MATCH, T and CT using the roster team's recorded side, including side switches and overtime. Rates keep their own denominator and coverage. ADR divides observed effective enemy HP by all played rounds and KAST divides positive K/A/S/T rounds by all played rounds.

The existing canonical `match-result@2` envelope contains M2 at `artifact.analytics` and an optional `statistics` field versioned as `match-statistics@1`. The latter contains the three complete registry projections, the profile measurements and the Classic Radar when available. The artifact reader checks the roster, source SHA, versions and round references. The field ships with the existing atomic result pointer, checksum and size bounds. No database migration or bulk rewrite is needed.

New API reads assemble the adaptive chart from stored measurements and publish the ready profile rows with the current publication revision. Profiles aggregates compatible per-match sums and rates from their numerators and denominators. Medians and rank outputs remain per-match observations. A historical result without the stat block can be projected through the same calculation using its stored evidence. Historical data without Replay position or equipment observations may still have blank values. Existing cached views can be discarded without data loss.

## Adaptive radar in the match report

The player report opens in **Adaptive** mode. Its **Classic** mode uses the original radar. The roster picker keeps the selected mode and scope when switching players. The scope selection uses the side played in each round.

`GET /api/v1/matches/:matchId/players/:playerId/style?scope=MATCH|T|CT` returns `player-style@1`. The selected axes refer to entries in `metrics`, where values, units, numerators, denominators, coverage and bounded evidence are available. An empty axis list can still have measured statistics. The cache keeps the selected outputs for four match results for up to five minutes. Each GET checks the result pointer and the optional EVP pointer before reusing the cached response.

`player-style-match-midrank@1` compares the same metric and unit among the participants in the selected scope. The cohort includes the selected player. Two different numerical values suffice for a comparison. A tie uses `(below + 0.5 × tied) / poolSize`. The chart multiplies this fraction by five and reverses it for `LOWER` metrics. `STYLE` describes how pronounced a trait was in this match. The selector ranks distance from the middle and useful rare achievements. Duplicate groups and category limits encourage diversity. Coverage and evidence labels explain values in the UI and remain independent of axis selection. H3 scores and EVP strengths remain catalogue diagnostics.

The MATCH chart has no separate participation threshold. A T or CT chart requires four played rounds in that scope, including exactly four. This is a display rule. The measurements and catalogue are available below that threshold. The locale kit supplies localized labels, calculation descriptions, numerical substitutions and units. For changed ratios the explanation identifies the denominator of the formula version stored in the result. The directions and links in the explanation use the existing localized Replay UI.

Request `&roles=1` with a scope to include `player-roles@1` in the same response. Omit the option for the original DTO. The scoring package uses `PlayerStyleBaseline` for chart comparisons and passes role preferences to the existing selection step. The four-round side rule applies only to the chart. Preferences only adjust the ordering of eligible candidates. A future reference population needs a new published normalization identity. HTTP projection reads the existing canonical artifacts and never loads Replay rounds. The explanation opens Replay links only for evidence matched to available Replay metadata.

## Running the projection

Build the worker and its workspace dependencies from the repository root. Supply the opaque player ID from the selected match. Omit `--player` for the whole roster.

~~~powershell
pnpm.cmd exec turbo run build --filter=@who-ruined/worker
pnpm.cmd player-style:project --registry
pnpm.cmd player-style:project --match <match-id> --player <player-id> --scope ALL
pnpm.cmd player-style:project --match <match-id> --player <player-id> --scope ALL --replay
pnpm.cmd player-style:project --artifact <exported-canonical.json.gz> --sha256 <gzip-sha256> --player <player-id> --scope MATCH
~~~

`--match` uses the existing GET routes at `http://127.0.0.1:5173/api/v1`. Override the base with `--api`. `--replay` optionally reads stored Replay v2 rounds one at a time for active-weapon, team and position samples. It does not load map geometry or calculate line of sight. `--artifact` uses an explicitly supplied exported `match-result@1` or `match-result@2`. When given, the checksum refers to the gzip file itself. The persisted normalized match and canonical binding remain subject to the existing artifact schema and reader checks.

## Contracts and provenance

- [Registry](../packages/scoring/src/player-style/registry.ts) is `player-style-registry@1` and expands the 50 groups in PLAYER-STYLE-00. A definition includes its formula version, unit, source, applicable scopes, evidence, duplicate group and suitability. New calculations with changed semantics use per-metric formula version `2`. Previously stored rows keep version `1`. The two versions remain readable and their values must be aggregated separately.
- [Projection](../packages/scoring/src/player-style/projection.ts) is deterministic on the same saved inputs. Use `projectPlayerStyle(sources, scope, playerId?)`. With a canonical result, use its `artifact.match` as `sources.match`. `MATCH`, `T` and `CT` use the roster team and side recorded in each round, including overtime. `ALL` is a CLI convenience that emits the three reports.
- [Result schema](../packages/contracts/src/player-style.ts) is `player-style-measurements@1`. Each row includes the raw value, numerator, denominator when meaningful, unit, availability, reason, coverage and bounded event/round references. `sourceBinding` holds the normalized demo SHA and available source versions. The published stats GET uses revision `0` as a sentinel, so the CLI exposes `publishedRevision: null` for this read.
- `AVAILABLE` denotes a complete measurement in its scope. `PARTIAL` denotes a usable value with diagnostic gaps. `UNAVAILABLE` has null values. `NOT_APPLICABLE` identifies an incompatible scope or scenario. A confirmed zero requires usable evidence. In a partial ratio, absence of an established match for the numerator does not turn an unknown attribute into a negative observation.
- `coverage.roundIds` identifies rounds counted by the coverage diagnostic where available. `expected` describes the coverage target, which can differ from the formula denominator. `evidence` lists actual anchors and is capped at 64 distinct event IDs and 64 round IDs. Use `truncated` to distinguish a shortened anchor list. New canonical players also have `roleRoundIds` for the complete positive round sets used by [role classification](player-roles.md). These sets stay internal to the report. The adaptive HTTP DTO keeps the original evidence limits.
- Current saved results use the common played-round scope, including supported partial participation, intersected with the selected side. An older public H3 report without the full seed can supply the union of observed and withheld `ROUND_IMPACT` round IDs. Its fallback scope is bound against valid normalized rounds and the stored verified-round count.

## Current denominators

| Metric | Numerator | Denominator |
| --- | --- | --- |
| ADR and KAST | Effective enemy HP established in the selected scope, or rounds with at least one established K/A/S/T condition | All played rounds in scope. An incomplete round stays in the denominator. |
| Headshot percentage and weapon kill share | Established headshot kills or kills assigned to the selected weapon class | All established enemy kills, including kills missing the attribute. An entirely unknown attribute produces an unavailable value. |
| Opening duel and first-contact participation | Rounds in which the player appears in the first established enemy kill or first established enemy bullet hit | All played rounds. Opening duel win rate uses only the player's established opening duels. Unresolved order at a shared tick cannot identify a first event. |
| Grenade use and composition | Established detonations or inferno starts of the selected type | All played rounds for uses per round. All established uses of the tracked grenade types for composition. Uses before first contact require an established chronological relation. |
| Clutch or post-plant conversion | Established wins | All established opportunities for that condition. Rounds without that condition contribute no opportunities. |
| Sampled movement speed and phase rates | Measured movement distance, or the actions/damage established in the phase | Applicable measured exposure time. An unrelated gap in a round does not remove its established exposure and actions. |

## Coverage by source

The CLI emits a definition for each parameterized metric. The table groups related entries by the inputs needed to get values.

| Families | Available in this stage | Missing or deferred |
| --- | --- | --- |
| Combat, damage, assists, harm, KAST | K/D/A, round rates, known headshots and weapon attribution, effective HP, ADR and KAST. Established multikills and trades survive gaps elsewhere in their rounds. | A missing attribute can limit the numerator and lower coverage. |
| Opening, trade, multikill | First established enemy kill, first established bullet hit, canonical trades and multikill rounds. Raw event order resolves ties where it is bound. | Unordered simultaneous events may leave the first action unresolved. Nearby trade opportunities need positional evidence. |
| Clutch, survival, numerical and phase context | Established terminal states, transitions, clutch opportunities and measured late or postplant exposure from the canonical timeline. | A conditional metric requires enough information to identify its particular state or interval. |
| Grenades, blinds and utility damage | Owned detonations/inferno starts, use shares and rates, attributed blinding, effective HE/fire HP and established flash-to-effect links. | Unlinked effects do not erase other linked observations. Smoke effectiveness and comparable HE/fire per-use linkage remain unavailable. |
| Map objectives | Confirmed plant/defuse/explosion, hostage rescue from a bound supplement, canonical attempt pairing and postplant conversion | Retakes need spatial evidence. Map prefix establishes applicability. It does not establish that an event was captured. |
| Economy and weapon use | Confirmed freeze mean, item flags, balance and round spend when present, matched team equipment gap, lower-gear kills, independently bound inventory and active-weapon samples, active entity carryover when both boundary observations identify it | Equipment-class cutoffs and contextual ADR depend on a future versioned classification. Public reads do not expose H3 equipment handles, inventory and round-end observations. Replay active share uses adjacent sampled intervals with the same known active class and both states alive. It has gaps and does not infer inventory or continuous equipped time. |
| H3 and EVP | Exact stored rating, family attributions and confirmed award strength | Unavailable in the absence of the bound stored source. Values are intended for diagnostics and are excluded from role inputs. |
| Position, timing, aim, higher-resolution and new evidence | Sampled distance and speed use adjacent alive observations in Source units. Team spacing uses the recorded nearest living teammate at samples with a complete teammate comparison. | Observed plant neighbourhoods, team separation, linked support and response timing are covered by [player-roles@1](player-roles.md). Full routes, higher-resolution aim, sightlines and smoke effectiveness need stronger position or map evidence. Economy transactions, communication, intent and causal claims need separate measurements. |

## Historical verification

These are records from PLAYER-STYLE-00/01. They were obtained before the current denominator rules and were not regenerated for this change.

Read-only run against 13 completed matches on five maps with 130 player-match rows. Each was projected in all three scopes twice, with byte-identical JSON between runs. Across the 130 comparable rows, both the ADR numerator and denominator matched the stored measured-stats API. The corpus included partial coverage, confirmed zeroes, side switches, differing eligible-round counts and hostage maps with inapplicable bomb measures. Historical H2 is covered by a synthetic canonical export and checksum-negative regression because the saved corpus used H3. Private H3 timeline, equipment and exact-link tests are separate from the public corpus.

### Dust2 reference, PLAYER-STYLE-00 §7

| Player | Metric | Stage 01 | Research comparison |
| --- | --- | --- | --- |
| 5 | First unique enemy-death duel involvement | 9/23 (39.13%), 4/11 T and 5/12 CT. Won 4/9. | 10/24 with all valid team rounds, including a round outside the player's verified participation. |
| 8 | Enemy blind events and KPR | 21 confirmed enemy-blind events. Measured API scope 23/24 rounds. KPR 31/23. | Same 21 confirmed events and 31/23 KPR. The known strict detonation count is 30 across 22 observed flash-use rounds. Research counted 31 detonations across 18 throw-active rounds in the wider scope. |
| 2 | AWP kill share and sampled active-weapon share | 15/25 verified kills. Optional Replay gives 496/1355.71875 seconds of stable known-weapon intervals (36.59%, partial), with AWP observed in 12 rounds. | 16/26 kills across all valid team rounds. The existing study did not use active-weapon intervals in this ratio. |
| 2 | ADR, measured KAST, legacy trade and fixed clutch | 1570/13 HP, 16/22 KAST rounds, 7 trades over 23 measured rounds, 1 fixed clutch win over 23 rounds. | Same numerators and denominators. Canonical trades are emitted separately even when their count equals the legacy value. |

## Downstream use

Baseline research should use the registry/version, `scope`, unit, formula and exact coverage together. Preserve observation count, `PARTIAL` and excluded scopes. Retain the match binding when building cohorts and aggregate numerators and denominators only for the same measurement semantics. The next steps can use the typed values directly.

- Baseline Engine consumes same-version, same-scope observations and can return cohort statistics keyed by metric ID and formula version.
- Role Classifier consumes applicable measured characteristics, evidence and sample sizes with its own separately versioned rules.
- Adaptive Radar Selector consumes the resulting comparable metrics with the registry's direction, duplicate group and suitability flags. It can select axes independently of frozen H3, EVP and fixed Radar outputs.

## Publication and consumers after the redesign

* Worker shares one prepared HP, death and trade history with M2 and the three Player Style scopes. The optional `statistics.breakdowns` in `match-statistics@1` stores one ordered prefix per played round and player. Each prefix includes K/D/A, enemy HP, ADR, HE, headshots, partial status and kills in the current round. The timeline is the only consumer of prefixes. Historical inconsistencies invalidate only the conflicting series. The persisted roster, played membership, order, side counts and non-null final values bind the projection to M2.
* The analytics endpoint joins these rows by player. Scoreboard, details, timeline and match comparison use `player-splits@1`. Player Style supplies compatible side totals. For older results without Style the adapter groups the shared canonical KAST observations by the player's actual round side, including incomplete played rounds in the denominator. There is no 128-round cutoff. Gzip, decoded-size and integrity checks still apply.
* MATCH, T and CT use the same `measureMultiKillBuckets` rules on their own played rounds. A round with no recorded side can contribute to MATCH alone. Player Style MATCH marked `multiKillVersion: match-multi-kills@1` supplies the four counts for the analytics response and Profiles. The API returns `matchMultiKills.counts` and `matchMultiKills.partial`. The table, charts and player cards use these fields together. A null count never falls through to the legacy number. Only responses without this projection use the original M2 display. Sorting and comparison keep missing values distinct from zero.
* A pre-marker report may contain aggregate M2 values that overwrote its MATCH observations. Reproject only these four Style measurements from the stored death history and participant scope. H2 uses its saved counted round IDs. Plain historical M2 without a participation binding retains the legacy response. New published rows require no event pass to display multikills. The frozen numeric M2 fields still feed scoring, awards and their consistency checks. Classic Radar measures 2+ rounds per 10 verified rounds independently of the exact 2/3/4/5+ categories.
* Side multikills use `side-multi-kills@1` for fully numeric buckets or a whole unavailable side. Mixed buckets use `side-multi-kills@2`. Deploy compatible API, artifact and Web readers before publishing v2. Each unknown count is null. A positive count survives gaps in other rounds and the split signals partial data. Zero requires exclusion in every applicable round. Three established kills in an open sequence exclude 2K but cannot establish exactly 3K. Five establish 5+ even in an open sequence. The stored M2 match totals and award inputs keep their existing contract.
* The denominator of ADR and KAST is all played rounds in the selected scope. Incomplete observation remains visible. A known zero, unavailable value and inapplicable scope are distinct. H3 exposure, awards and radar selection use their own policies.
* Profiles consumes the [compact side measurements](player-profiles.md) and never needs the timeline. Rolling deployment must upgrade DTO readers before enabling extended writers. Coordinate Web and API deployment because the new Web requires a publication header and older strict split readers do not accept the added KAST fields. No historical results are modified.
