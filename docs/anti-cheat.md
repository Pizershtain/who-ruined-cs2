# Anti-Cheat service

`GET /api/v1/matches/:matchId/ban-status` returns the versioned `match-ban-status@1` contract from `@who-ruined/contracts`. Use the same Gateway address as the site, including on the LAN. The route requires only a saved match ID. It accepts no account credentials, query parameters, or list of SteamIDs.

Gateway routes directly to `apps/services/anti-cheat`. The service reads the existing versioned Core match over internal HTTP. It validates the match ID, checks SteamID64 values and groups repeated SteamIDs under one lookup, retaining all corresponding match player IDs. Players without a valid ID appear in `unverifiedPlayerIds`. A deleted or unreadable match cannot initiate a provider lookup. The service uses no database, demo files, or Core credentials.

## Run and configure

The standard `scripts/dev-up.ps1` and existing `scripts/dev-up-lan.ps1` launch Anti-Cheat by default. Local-only startup accepts `-WithoutAntiCheat`. Compose keeps port 3003 private and uses its `GET /healthz` for liveness, independent of provider credentials or availability.

1. Sign in to your Steam account and register a Steam Web API user key. [Steam key registration](https://steamcommunity.com/dev/apikey).
2. In FACEIT App Studio, create or open your application, open **API Keys**, and generate a **Server side** key. [FACEIT API keys](https://docs.faceit.com/getting-started/authentication/api-keys/).
3. Add the values to the ignored `.env` in the repository root or set them in the shell that launches Compose. Edit only these entries if the file already exists. Compose passes them only to Anti-Cheat, and the dev script redacts them from its saved configuration.

~~~dotenv
STEAM_WEB_API_KEY=
FACEIT_API_KEY=
~~~

Run `powershell -ExecutionPolicy Bypass -File .\scripts\dev-up.ps1` from the repository root to apply the credentials. Use the existing `dev-up-lan.ps1` command for LAN access.

For a live check, request `/api/v1/matches/<saved-match-id>/ban-status` through Gateway for a completed match. Compare player bindings with Core's `/api/v1/matches/<saved-match-id>` and check each source status. Repeat the request before the TTL expires and compare per-source `checkedAt` on successful responses. A missing key yields `NOT_CONFIGURED`. An upstream HTTP 401 or 403 yields `ERROR` with `ACCESS_DENIED`, or FACEIT `PARTIAL` if the account was verified before the bans request was denied. Count a provider as verified only after an authenticated response.

## Provider data

- **Steam** batches uncached IDs in one `ISteamUser/GetPlayerBans/v1` request on the public Web API host. The contract returns VAC flag/count, game-ban count, and Steam's `DaysSinceLastBan` value. Valve's method example also shows a `bans` array with `AppIdMin`, `AppIdMax`, `BanType`, `BanStartTime`, and `BanProviderId`. Availability on the public host with a user key and the interpretation of these fields still require verification. The adapter leaves these fields out of the DTO. No CS2 association follows from a positive game-ban count. [Steamworks method reference](https://partner.steamgames.com/doc/webapi/ISteamUser#GetPlayerBans). [Steamworks Web API hosts](https://partner.steamgames.com/doc/webapi_overview#requestformat).
- **FACEIT** uses `GET /data/v4/players?game=cs2&game_player_id=…`, verifies the returned CS2 account binding, then reads `GET /data/v4/players/{player_id}/bans`. Each verified record keeps the provider's reason, type, game and timestamps when present. Only explicit reason labels yield a cheating or behavior category. `active` reflects known start and end times. For an open-ended report with no supported interpretation of the end time, it can remain `null`. `BANS_FOUND` includes expired sanctions. [FACEIT Data API](https://docs.faceit.com/api/data/).

`NO_BANS` means the given provider returned a valid result with no sanctions. `ACCOUNT_NOT_FOUND` applies only to a FACEIT account lookup returning 404. `UNAVAILABLE` covers network, timeouts and throttling. `ERROR` covers invalid responses and HTTP failures. FACEIT can return `PARTIAL` with verified account/sanction data when a page or row cannot be verified or the lookup reaches the three-page limit. `checkedAt` shows when that source's result was received. Bans remain informational and do not affect ratings, reports, or awards.

## Bounds and failures

Anti-Cheat allows at most 32 distinct validated IDs per request. It reads a maximum 16 MiB Core match response and processes at most two distinct match lookups at once. Cache entries are per source and SteamID, with configurable `ANTI_CHEAT_STEAM_TTL_SECONDS` (3600) and `ANTI_CHEAT_FACEIT_TTL_SECONDS` (1800). Failed or incomplete lookups cache for at most 15 seconds. Concurrent requests share in-flight lookups. Each service process owns its own cache and quota state, which reset on restart.

Provider concurrency and rolling request budgets are global to the process, independent of client address. Temporary network and 5xx failures receive at most one retry within the lookup deadline. A 429 pauses new requests to that provider per its `Retry-After` header or for 60 seconds when it is absent. Other source results remain available. When Anti-Cheat itself is stopped, Gateway returns a controlled 503 for this route. Core, Profiles and sign-in remain available.

Auth uses the internal GET `/internal/v1/faceit/:playerId` for [linked FACEIT statistics](auth-service.md#faceit-in-personal-settings). This route is absent from the Gateway allowlist. It shares the FACEIT client, process budget (six concurrent requests and 120 requests per rolling minute) and player cache with ban checks. These are local limits. Provider quotas may be lower. A validated CS2 SteamID and FACEIT UUID alias the same cached player. Player data is cached for up to 30 minutes and the combined profile for up to 15 seconds. Only Auth persists the snapshot. No OAuth credentials or Who Ruined sessions are sent to Anti-Cheat.

Core uses `GET /internal/v1/faceit-matches/:id` for [matchroom metadata](demo-import.md). This private route shares the existing FACEIT transport and limits. Identical match requests coalesce and cache for up to 15 seconds. Core alone handles file transfer, signing and upload admission. Keep the route private because provider responses may contain signed URLs.
