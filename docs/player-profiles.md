# Player Profiles

```mermaid
flowchart LR
  A[Core API and Worker] --> B[Core PostgreSQL]
  A --> C[Core immutable artifacts]
  B -- same commit --> D[Core MatchPublication outbox]
  D --> E[Core publication HTTP feed]
  C --> E
  E -- pull and versioned snapshot --> F[Profiles]
  F --> G[Profiles PostgreSQL database]
  F --> H[Profile and history HTTP API]
  I[Public Gateway] --> H
```

Profiles is a separately deployable NestJS application. It imports public contracts only. Core retains its existing parser, normalizer, scoring, worker, storage and match routes. The same PostgreSQL server can host both databases in local Compose. The Profiles runtime login owns its database and has no rights on Core tables; the database provisioning process is a separate one-shot container. Profiles never mounts Core artifacts.

Profiles has its own build, deployment, data and recovery. The PostgreSQL outbox and versioned pull API provide durable delivery and replay. Public profile and history reads use Gateway. Synchronization calls the authenticated Core feed directly, so it can continue while Gateway is down. [Gateway routing](api-gateway-and-service-layout.md).

## Publication protocol

The Core migration creates `MatchPublication` and bootstraps existing published pointers. The trigger writes events inside the same transaction as the result or deletion pointer. This covers PARSE, RESCORE, rating rebuild, EVP backfill, admin publication and deletion/recovery without a client-specific hook. Tombstones survive the match FK cascade. A transaction-scoped advisory lock serializes revision allocation and is released at commit; a fast commit cannot overtake a smaller revision. Rollbacks can leave gaps. No remote calls or indefinite subscriber retention locks occur in a Core write transaction.

The bearer-authenticated `GET /api/v1/internal/match-publications?after=<revision>` returns up to 100 notifications in revision order under `match-publications@1`. The authenticated `GET /api/v1/internal/match-publications/:id` reads the current pointer and revision in one database snapshot and validates the bounded immutable artifact before projecting `match-publication-state@1`. It may return a newer revision than requested via the feed. `EXCLUDED` represents a deletion or a canonical policy outside the H3 profile scope. Corrupt canonical sources remain errors. Corrupt or absent EVP leaves independent measurements readable with unknown EVP outcomes; its own API still reports the integrity failure.

Profiles persists the feed cursor and pending match IDs in one transaction, then fetches and applies snapshots independently. Per-match revision fencing and a primary key on `(steamId, matchId)` make replay idempotent. Pending errors back off and other matches proceed. Ready status lists unprocessed and retrying counts. Pending work and tombstones survive restart. Duplicate byte-identical uploads across parser versions are deduplicated when reading by SteamID and demo SHA-256. The newest surviving uploaded record wins, with match ID as stable tie-break. If it is deleted, an older surviving copy can become the representative. The latest trustworthy nickname is derived from displayed match history.

## Development and recovery

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\dev-up.ps1
powershell -ExecutionPolicy Bypass -File .\scripts\dev-down.ps1
```

Public profile reads use `http://127.0.0.1:5173/api/v1/players/…`. Direct Profiles diagnostics use loopback port 3001 by default (`-ProfilesPort`). The helper keeps PostgreSQL credentials and the Core publication token in `_local-dev` and redacts them from the rendered Compose config. On the diagnostic port, `GET /api/v1/health` is liveness and `GET /api/v1/ready` reports storage availability and catch-up state. Profiles can serve its checkpointed projection while Core is offline.

To run Profiles natively, use an owned PostgreSQL database, set `PROFILES_DATABASE_URL`, `PROFILES_CORE_URL` and the same `MATCH_PUBLICATION_TOKEN` as Core, then run `pnpm exec turbo run build --filter=@who-ruined/profiles...`, `pnpm --filter @who-ruined/profiles migrate` and `pnpm --filter @who-ruined/profiles start`. The service binds to localhost by default. PostgreSQL migrations live in `apps/services/profiles/prisma/migrations`; the Core feed migration resides in `apps/core/prisma/migrations`.

The profile route reads a saved aggregate and returns its revision and freshness in response headers. Use `pnpm --filter @who-ruined/profiles rebuild --replay-core-feed` with the Profiles connection configured to replay the retained feed within the same Core database lineage. The existing projections remain readable with a rebuilding marker. Use the verification and repair modes to diagnose local aggregate differences. [Projection recovery and measurement](profiles-aggregation-and-demo-reuse.md#profile-projection).

`X-Profile-Sync-State` reflects the requested player. `CURRENT` requires a healthy, caught-up Core feed and no pending work that can affect that player. Tombstones can affect the previous projected roster. A validated snapshot for the pending revision can identify the union of the previous and incoming rosters, even when saving its projection needs to be retried. Pending work with unknown scope, a Core outage or an unread feed keeps profiles `STALE`. Global backfill or replay returns `REBUILDING` and keeps any saved summary readable. A missing profile returns 404 when current and 503 while its result is still uncertain. The internal readiness endpoint still reports the entire pending queue.

## Measurement boundaries

| Channel | Degradation and retained data |
| --- | --- |
| Parser and normalization | Equipment sampling's explicitly typed native capability failure leaves equipment evidence empty. The primary parser envelope, file binding and normalized relation checks remain strict. Unsafe streams cannot be repaired by guessing. |
| M2 and measured stats | Absent or invalid rounds are isolated. For kills, assists, opening and trade counts, the measured projection uses the existing M2 definitions on supported rounds; KAST requires confirmed roster exposure for the round. Without timing evidence, a trade rate is unavailable. |
| Damage, ADR, HE and fire | Verify the same capped enemy HP damage against the target's round ledger. Confirmed hits contribute to totals even in some incomplete rounds. ADR uses only complete rounds with an observed damage stream; its numerator and denominator describe the same rounds. A broken HP chain stays unknown until a valid observation re-establishes it. |
| Flash | Event counts can remain available when durations are missing. Verified duration sums can survive as partial observations. |
| H3 explanation | Policy-gated families, unavailable contributions, frozen identity and award thresholds retain their original semantics. The measured projection is independent when some ratings or families are withheld. |
| Radar | Existing comparison logic and the confirmed-evidence extension retain their semantics. Profile axes divide exact stored Radar numerators by the sum of comparable counted rounds and use the same normalization version. Count-based axes are expressed per ten rounds. A lower-bound contribution without an exact comparable rate stays in measured totals. |
| EVP/APIs | Own report readers validate integrity. Missing or invalid optional EVP leaves match measurements and separate known awards readable; an unknown EVP outcome cannot become zero. |
| Profiles | Aggregates report available, partial, unavailable and inapplicable values independently. No repair of canonical byte streams, unknown denominators, unknown identity or guessed awards. |

The pipeline does not infer match timestamps from upload time. Core passes through an authoritative UTC match timestamp when supplied in `match.provenance.playedAt`. Current native captures do not supply one. Keep it null when unknown and expose the distinct upload timestamp. Neither normalization time, file metadata nor game-relative seconds establish that date. Hostage rescues use recorded supplemental events; a missing observation cannot confirm zero. The local read model handles only H3. Existing canonical reader compatibility remains separate.

## Side measurements and consistent paging

Core adds optional `profile-sides@1` to each eligible player in the publication feed. T and CT carry played rounds plus version 1 of `kills.m2`, `deaths.m2`, `assists.m2`, `adr.verified` and `kast.canonical`. A changed formula needs a compatible projection or a new version. Each measurement carries numerator, denominator, status and expected/observed rounds. Aggregation sums compatible numerators and denominators before division. H3 ratings remain grouped by policy. The history includes the match revision. An unknown play date remains null even if the upload time orders the list.

The aggregate and history use existing JSON columns. The summary returns an opaque `X-Profile-Snapshot` alongside revision and synchronization state. Each history page reads its snapshot and rows in one repeatable-read transaction. The token incorporates the aggregate row generation and the high-water revision, so a delayed lower revision also invalidates older pages. Compare tokens for equality only. A changed snapshot requires restarting pagination.

Upgrade Profiles and other strict readers before Core writers. Historical rows without sides remain readable. An explicit `pnpm --filter @who-ruined/profiles rebuild --replay-core-feed` can add missing side data at equal revision only for matching demo SHA, SteamID, player and team. It can also upgrade the four legacy multikill measurements when the incoming player carries the new measurement version. All other saved facts and awards are preserved. Rebuilding only local aggregates cannot supply missing Core measurements. No direct access to demo files or automatic database migration is needed.

### MATCH multikills

Core publishes `doubleKills`, `tripleKills`, `quadKills` and `aces` from Player Style MATCH with the optional player marker `multiKillVersion: match-multi-kills@1`. Each has its own observed and expected rounds. A positive sum survives missing observations. A zero is conclusive only across the full applicable sample. The public and personal summaries share this aggregate. Deploy compatible readers before the new writers. Existing local projections retain their prior values until a new publication or an explicit feed replay. Equal-revision enrichment is idempotent and uses the same identity and SHA checks as side enrichment. No source demo is needed.

## Playing style and roles

The personal and public profile summaries use the same materialized `profile-style@1` data.
This is a descriptive heuristic. It is not a calibrated probability or a measure of skill.
Its inputs exclude rating, MVP, EVP, Who Ruined, win rate and round outcomes as labels.
A future Baseline Engine can compare versioned measurements with their observation counts.
There are no population baselines or percentiles in this policy.

### Storage, compatibility and update

1. Profiles requests `X-Profile-Style: 2` on the existing private Core publication feed.
   Core attaches a compact `styleSource` (`profile-style-source@1`, projection revision 2, classifier `player-roles@1`)
   to each bound participant in the state response. The public measured-stats route stays unchanged.
   [Core projection](../packages/scoring/src/player-style/profile-style.ts) reads the three saved
   canonical scopes by player and team. Pre-statistics artifacts use the existing canonical projection.
   No demo, map, Replay or historical archive is opened for this feature.
2. The subscriber stores the sample in the existing participation JSON. The transactional
   [store](../apps/services/profiles/src/store.ts) replaces a changed publication, removes excluded
   results and recomputes affected summaries. At the same publication revision, a matching match,
   SHA, player, team and SteamID permit replacing an obsolete or different style sample.
   An identical replay leaves the participation untouched. Old samples without projection revision 2
   remain readable but do not supply classifications. Replay also fills a missing played time for
   the same SHA and refreshes the affected windows. A later revision of that SHA without a date
   retains a known match time.
   Existing summary and participation JSON remain readable without these optional fields.
3. The [builder](../apps/services/profiles/src/profile-style.ts) consumes the same cursor as the
   rest of the profile. One latest upload per SHA contributes. Order is descending by played time
   with upload time as the per-match fallback, then match ID. Each window exposes its ordering
   as PLAYED, UPLOADED or MIXED. The ALL, 10 and 20 windows count actual
   matches including missing observations. MATCH, T and CT are independent. Work is linear in the
   distinct matches during refresh. Trend storage is bounded to the first 20 positions per role.
4. Web requests `GET /api/v1/players/:steamId/profile` with `X-Profile-Style: 2`.
   Read `style.windows[ALL|10|20].scopes[MATCH|T|CT]` from the saved summary.
   The profile GET does not scan history. The original public opt-in 1 omits ordering metadata. Without opt-in the style block is omitted.
   Public history omits the private sample. Existing freshness, revision and snapshot headers apply.
   The updated private reader requests revision 2 so older subscribers do not receive new fields.
   Switches are local and do not request another history page.

Deploy compatible Profiles readers and Core before enabling the Web view. For an existing installation,
schedule **one** `pnpm --filter @who-ruined/profiles rebuild --replay-core-feed` in the configured
Profiles environment with its worker running. This replays the existing publication feed, including
unchanged revisions. Rebuilding local aggregates alone cannot add missing source rows. No schema
migration, reparse or rescore is required. Until enrichment, aggregates with no style sources omit
the section. Keep old response negotiation until strict clients have migrated.

### Evidence and thresholds

Only measurements with compatible registry source, scope, unit and pinned formula versions enter
a cohort. The source schema fixes the classifier and the projection pins the metric versions.
A changed input definition requires a new sample version and separate projection. Never mix cohorts.
Use saved primary **and** additional assignments from the [single-match classifier](player-roles.md).
Where absent, reuse that classifier on compatible measurements with complete positive round
membership. A truncated diagnostic list is insufficient. Missing spatial evidence consumes applicable
exposure without counting as a negative. Compatible event or weapon evidence remains usable independently.

For each eligible match and role, let k be distinct assigned rounds, n observed rounds and e
expected applicable rounds. A negative requires complete joint round coverage of the anchor and
its corroboration. Equal counts with different IDs cannot establish it. A weapon share must be
complete. If both fire and freeze could still qualify a majority user, both channels must be closed.
Missing measurements add known applicable rounds to sum(e) only, including matches without a style
source. Use played rounds for the relevant side, excluding inapplicable scenarios. Unknown side
allocations are never split by guesswork. At least two observed rounds are needed to test repetition. For one-side roles, cap MATCH exposure at the known
rounds on the applicable side. Flex uses the classifier's recurring distinct tactical functions
within one side. MATCH pools the disjoint side samples for Flex only. Neither switching sides nor
alternating weapons establishes Flex. A negative Flex requires common coverage across
all applicable tactical functions. A missing side cannot establish a negative MATCH Flex.

- Require at least 5 assessed matches, 30 observed rounds, half the selected matches and half the
  expected exposure across all applicable matches. Five permits a 3/5 majority with two atypical matches.
  Thirty limits the weight of an individual round to at most 1/30. The coverage floors prevent
  classifying an entire period on a small observed minority. These are engineering defaults,
  not empirically fitted cutoffs.
- Strength = sum(k) / sum(n). Frequency = matches with k > 0 / assessed matches.
  Frequency at least 60% yields a recurring role. Order recurring roles by strength × frequency
  × sum(n) / sum(e), then total episodes descending, then role ID ascending. The first is primary,
  the others additional. Less frequent positives are situational. A scope without a recurring role
  has no forced primary. Distinguish SITUATIONAL, NO_PATTERN and INSUFFICIENT_DATA.
- Stability = 1 − mean absolute difference of successive k/n. Require at least three observed adjacent
  pairs. Never bridge missing matches. Strength change compares the most recent h matches with the
  preceding h, where h = min(10, floor(window matches / 2)). Require three measured matches on each
  side. Display the difference in percentage points. Undefined comparisons stay null.
- Traits pool the registry numerators and denominators before multiplying by 100. They cover first
  firearm contact participation, AWP and rifle active time shares, bombsite exposure and separation
  from teammates. Show measured match coverage on partial values. Do not invent site data for
  historical results without spatial observations.

### Manual acceptance

1. Compare the same player in personal and public summaries. Check primary, additional and situational
   roles, frequency counts and confirmed zero traits. One unusual match must not create a primary.
2. Switch MATCH/T/CT and ALL/10/20. Compare an entry on attack and a hold on defence with a genuine
   same-side Flex. Verify signs and comparison periods after a switch of specialization.
3. Try fewer than five matches, a sparse history and an old match without positions. Check the
   insufficient-data state, absent traits and null comparisons. Missing matches still occupy their positions.
4. On an authorized development installation, republish one changed result and replay the feed twice.
   Check the match count, revision, REBUILDING indicator, final summary equality and deletion of a match.
5. Check keyboard navigation, narrow layouts, RTL, reduced motion and network requests. There should
   be no additional history fetch when switching windows, and no demo or Replay requests.
