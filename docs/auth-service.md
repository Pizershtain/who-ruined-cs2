# Auth service

Auth at `apps/services/auth` owns Who Ruined accounts, token lifecycles, local credentials and Steam identities. It runs as an optional NestJS process with its own Prisma Client, migrations and dedicated PostgreSQL 17 cluster. Gateway exposes the Auth routes listed below. Core and Profiles keep their public routes and their private publication protocol independently of Auth.

## Within Auth

| Data | Responsibility |
| --- | --- |
| `AuthUser` | Permanent UUID, display name, status and timestamps |
| `AuthPassword` | Unique canonical login and Argon2id password hash |
| `AuthExternalIdentity` | Provider-verified identities, unique on `(provider, providerUserId)` |
| `AuthPlayerLink` | Manual or Steam-verified SteamID64 and in-game nickname, keyed by account UUID |
| `AuthSteamFlow` | Expiring OpenID challenges, browser binding digests, and one-time verified results |
| `AuthSession`, `AuthRefreshToken` | Session family with absolute/idle expiry, revocation and token-digest history for reuse detection |
| `AuthLoginLimit` | PostgreSQL counters for independent source-address and canonical-login limits |

Usernames accept 3–32 ASCII letters, digits, underscores and hyphens, starting with a letter or digit. ASCII case is folded before uniqueness checks. Display names support Unicode. Passwords are not normalized and are limited to 1,024 UTF-8 bytes. Registration, the first local password for a Steam account and the operator CLI use the shared minimum of 8 Unicode code points. Signing in with an existing password does not reapply the new-password minimum. Argon2id uses a random salt per password. The default cost is 19 MiB, two iterations and parallelism one. Environment settings can raise the bounded cost. Login performs a dummy Argon2id verification for unknown accounts and uses the same credential error for invalid passwords and disabled accounts. [OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

The dedicated PostgreSQL container prevents Core's existing PostgreSQL admin role from reading Auth. Auth connects as `wrc_auth`, a non-superuser limited to its database, and applies only its own migrations. The provisioner uses a separate admin secret. The runtime sees the Auth database network and the private Gateway link. Core, Profiles and Web have no connection to the database network. Profiles owns the published match statistics and aggregates.

## Tokens and request protection

- Access tokens are ES256 JWTs valid for 12 minutes by default. They contain `iss`, `aud`, `sub` (account UUID), `sid` (session UUID), `iat` and `exp`. The issuer is `<AUTH_ORIGIN>/api/v1/auth`, the audience is `who-ruined-api`, `typ` is `at+jwt` and `kid` identifies the configured P-256 public key.
- Refresh tokens use 32 cryptographically random bytes. Auth stores only their SHA-256 digests and tracks rotation with a session-row lock. A second use of a spent token revokes the family. Logout revokes the family and clears the cookie. Session tokens have a 30-day absolute lifetime and a 7-day idle lifetime by default. Password rotation and account disable revoke existing families. Repeated logout returns 204.
- The browser receives a host-only `HttpOnly; Secure; SameSite=Strict; Path=/` production cookie named `__Host-wrc_refresh`. The explicit `local-dev` mode accepts exact `http://127.0.0.1:<port>` and uses `wrc_refresh_dev`.
- The LAN launcher configures two exact origins behind Gateway: the private IPv4 HTTP address and the local `127.0.0.1` HTTP address. Both use the same accounts and rate limits. The LAN origin has its own JWT issuer and host-only `HttpOnly; SameSite=Strict` cookie, `wrc_refresh_lan_dev`. Its stable, revocable refresh secret lets browsers without Web Locks reload and refresh concurrently. The digest is scoped to LAN mode and the session is capped at eight hours with a maximum two-hour idle timeout. Production and loopback retain refresh rotation. LAN HTTP does not encrypt passwords or cookies. Use test credentials and a trusted home network.
- Cookie writes including login, refresh, Steam finish, changes to sign-in methods and logout require an exact `Origin` and matching Gateway-supplied host and scheme. If Fetch Metadata is supplied, `Sec-Fetch-Site` must be `same-origin`. Missing or foreign Origin is rejected. SameSite adds a separate browser control. Gateway overwrites forwarded IP, host and scheme before proxying.
- Default login limits are 20 attempts per minute per source and six per canonical login, shared across replicas through PostgreSQL. Each process allows up to two concurrent Argon2id checks. JSON login requests are limited to 4 KiB. Auth responses use `Cache-Control: no-store`. Logs contain request IDs and event or status information.

## Routes

| Method and route | Success | Credentials used |
| --- | --- | --- |
| `POST /api/v1/auth/login` | 200, tokens DTO and refresh cookie | JSON username and password |
| `POST /api/v1/auth/register` | 201, tokens DTO and refresh cookie | Same-origin JSON username and password, with an optional `steamId` |
| `POST /api/v1/auth/refresh` | 200, new tokens DTO and rotated cookie | Refresh cookie |
| `POST /api/v1/auth/logout` | 204, cleared cookie | Refresh cookie when present |
| `GET /api/v1/auth/me` | 200, account DTO | Bearer access JWT and active Auth session |
| `GET /api/v1/auth/player-link` | 200, `auth-player-link@1` for manual or absent links, `auth-player-link@2` for verified links | Bearer access JWT and active Auth session |
| `PUT /api/v1/auth/player-link` | 200, saved link | Bearer access JWT, active Auth session and same-origin JSON with `steamId` and `nickname` |
| `DELETE /api/v1/auth/player-link` | 200, `UNLINKED` | Bearer access JWT, active Auth session and same origin |
| `POST /api/v1/auth/steam/start` | 200, Steam redirect URL and 10-minute OpenID cookie | Same-origin JSON with `mode`, access JWT for `LINK` or `REPLACE`, and the Who Ruined password for `REPLACE` |
| `GET /api/v1/auth/steam/callback` | 303, fixed application return page | OpenID response and matching OpenID cookie |
| `POST /api/v1/auth/steam/finish` | 200, tokens DTO and refresh cookie | Same-origin JSON with `state` and `claim`, OpenID cookie, and an active refresh cookie to link or claim. See the choices below |
| `POST /api/v1/auth/password` | 200, new session | Bearer JWT, same-session refresh cookie and JSON `username`, `password` |
| `POST /api/v1/auth/password/change` | 204, clear refresh cookie | Active access JWT, JSON `currentPassword`, `newPassword`, `confirmation` |
| `POST /api/v1/auth/password/recovery/start` | 200, Steam URL and HttpOnly challenge cookie | Same-origin JSON `{}`, no account lookup |
| `POST /api/v1/auth/password/reset` | 204, clear challenge and refresh cookies | Matching recovery cookie and JSON `state`, `newPassword`, `confirmation` |
| `POST /api/v1/auth/steam/unlink` | 200, new session | Bearer JWT, same-session refresh cookie and JSON `steamId`, current `password` |

The Auth schemas live at [packages/contracts/src/auth.ts](../packages/contracts/src/auth.ts). Private `/api/v1/auth/health` and `/api/v1/auth/ready` are available on the service network. Readiness queries the owned schema. Operator commands and diagnostic routes are private. If Auth is stopped, Gateway returns `503 AUTH_UNAVAILABLE` for its routes. Public reads and jobs continue on their existing upstreams.

Registration uses the same password rules as the operator CLI and creates an active account, its credential, an optional manual player link and the first session in one transaction. The login keeps its entered case for display and is canonicalized for authentication and uniqueness. If that login already exists, the endpoint returns `409 USERNAME_TAKEN`. After a lost response, use the login form with the same credentials. Registration has a separate maximum of five attempts per minute per source IP, capped by the configured login IP limit, and shares the existing per-process Argon2 limit. A linked account uses the login as a fallback nickname until the user changes it in About me.

Manual links use `source: MANUAL` and `verificationStatus: UNVERIFIED`. Several accounts may have entered the same SteamID64 before verification. Verified links use `source: STEAM` and `verificationStatus: VERIFIED` and reject manual edits and deletion with `STEAM_LINK_CONFLICT`. Public player history still reads from Profiles.

## Steam sign-in and linking

The browser opens [Steam OpenID](https://partner.steamgames.com/doc/features/auth#website) directly. Auth verifies the assertion at the trusted Steam HTTPS endpoint. It binds the signed return URL to the configured site origin and one-time state. A separate `HttpOnly; SameSite=Lax` cookie makes the top-level callback possible while refresh cookies retain `SameSite=Strict`. The callback redirects to a fixed application page. Only the subsequent same-origin finish request can issue the JWT and refresh cookie. PostgreSQL serializes writes for the same SteamID and rejects reuse of a consumed flow.

- Send `{state, claim: false}` after a successful callback. A verified identity signs in to its existing UUID. An unlinked identity returns `409 STEAM_SIGNUP_REQUIRED`. Keep the challenge for the user's choice. Only an explicit click sends `{state, claim: false, create: true}`. The user, provider identity, verified player link, session, refresh digest and challenge consumption commit together. An already claimed identity rejects stale signup attempts.
- A manual match returns `409 STEAM_LINK_REQUIRED` on the initial check. This hints at an existing account. The verified Steam owner can still choose explicit signup or sign in to a local account and confirm with `{state, claim: true, accountId}`. The UUID must match the session cookie. A different manual ID on the selected account must first be cleared. Other accounts keep their manual links, credentials and sessions. Only verified provider identities reserve a SteamID for sign-in.
- About me uses a session-bound `LINK` challenge. Replacement requires `REPLACE`, the current local password and OpenID proof for the new account. Unlink checks the expected verified ID and the current password. The first verified link (including manual confirmation), replacement and unlink revoke prior sessions of the affected account and issue a new one in the same transaction. An ordinary repeat Steam login leaves other sessions active. `LAST_LOGIN_METHOD` prevents removing the sole credential.
- After Steam signup, add a username and password in About me now or later. This action only adds the first credential. It uses registration validation, rate limits and Argon2id. It requires a Steam proof no more than ten minutes old. After `STEAM_REAUTH_REQUIRED` confirm the same Steam account again. Refresh never extends this window. Successful addition revokes earlier sessions and issues a new one.
- Optional server-only `STEAM_WEB_API_KEY` enables [GetPlayerSummaries](https://partner.steamgames.com/doc/webapi/ISteamUser) after OpenID verification. Allow HTTPS to steamcommunity.com and optionally api.steampowered.com. Auth sends the key in the [Steam API header](https://partner.steamgames.com/doc/webapi_overview/auth), refuses redirects and limits the response to 16 KiB and two seconds. Only the exact SteamID may supply display fields. Missing or invalid fields leave prior metadata intact for the same identity. A new identity can use a fallback name and omit its avatar. A subsequent Steam sign-in retries enrichment. Browser images come directly from validated Steam avatar hosts with no referrer.
- Deploy Auth migration `20261221120000_auth_steam_account` before updating Auth, Gateway and Web together. It adds nullable metadata, a nullable session proof timestamp and a unique partial index for one Steam identity per UUID. Existing UUIDs, credentials and links remain in place. Older sessions can still sign in but need fresh Steam proof before adding credentials. Strict legacy `auth-player-link@2` readers retain their original response. Personal settings request the optional `avatarUrl` with `Prefer: include="steam-avatar"`. Old confirmation forms without an account UUID must reload before claiming a link.

### Manual acceptance

1. Use a fresh Steam account from both Login and Register. Cancel, then retry. Leaving the choice screen must create no account. Confirm creation and check About me, nickname, avatar, SteamID and profile link. Repeat without the optional key.
2. Sign in again and verify the same UUID. Add credentials, retry a taken username, then check password login. A Steam-only account cannot unlink. A stale session must ask for fresh proof.
3. Enter a manual ID on a local account. Verify that both explicit signup and linking to an existing account are offered. Check the original account remains accessible by password and keeps its unverified link if another account is chosen. Verify the linking account's prior sessions stop working, and a stale confirmation from another tab fails.
4. Replace Steam with a different Steam account, then unlink with the correct password. Verify old sessions stop working, local login still works and the old Steam identity cannot access this account.
5. Check expiry, a repeated callback, a conflicting verified ID and Steam unavailability. Try narrow screens, keyboard navigation and a right-to-left locale.

The migration `20261201120000_auth_steam_openid` adds verified link states, a SteamID lookup index and the temporary flow table. Existing links remain unverified. Compose gives Auth a dedicated egress network for Steam HTTPS. Auth exposes no host port, and its database remains on its private network.

## Changing or recovering a password

Both forms validate the same new-password policy and confirmation in Contracts and Auth. Only the two multi-password bodies have a 20 KiB transport limit to accommodate JSON escapes. Individual password limits remain unchanged. Change requires an active session and the current password, subject to the same IP, username and Argon2id concurrency limits as login. Auth checks the session and password generation again under the account lock.

Recovery starts a fresh, rate-limited Steam OpenID challenge with a server-side recovery flag. The fixed callback, origin and browser proof checks are shared with normal Steam sign-in. Only a verified response can bind a grant to an account. The return URL carries a public state identifier. The separate random proof stays in the HttpOnly cookie. Starting another Steam flow in the same browser replaces that cookie. A grant expires ten minutes from the original start, even if the callback arrived late.

- The verified Steam identity and a matching verified Steam player link must belong to the same active account. A manually entered ID alone never qualifies. Unknown or ineligible identities receive no grant. No account is created.
- An account without a password is directed to sign in through Steam and use the existing first-password form.
- A recovery challenge cannot finish a normal sign-in, signup or link. A normal challenge cannot reset a password. Unlinking or replacing Steam invalidates outstanding grants.
- After hashing, Auth locks the account, rechecks the verified Steam binding and conditionally consumes the unexpired grant. Credential replacement, cancellation of other grants and revocation of all sessions commit together. There is no automatic login. The UI clears local access and signals other tabs to sign out.
- Auth checks the session on access and refresh. A standalone JWT signature check alone cannot see revocation. A future offline consumer requiring immediate revocation must also check session status.

Deploy migration `20261225000000_auth_password_recovery` and replace Auth before enabling the new Gateway routes and Web forms. Existing flows default to normal OpenID. Drain old Auth instances before serving recovery requests. The Auth container runs Prisma migrate deploy at startup. No additional Steam callback, secret or environment setting is required.

See [OWASP authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html) and [OWASP password recovery](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).

## Operator workflow

Run from the repository on Windows.

~~~powershell
powershell -ExecutionPolicy Bypass -File .\scripts\dev-up.ps1
powershell -ExecutionPolicy Bypass -File .\scripts\auth-dev-user.ps1 -Operation create -Username dev-user -DisplayName Developer
powershell -ExecutionPolicy Bypass -File .\scripts\auth-dev-user.ps1 -Operation check -Username dev-user
~~~

The startup command includes Profiles and Auth by default. The script keeps generated PostgreSQL secrets and the private signing key under the ignored `_local-dev/auth` directory. Use `-Operation rotate-password` to set your own password through a hidden prompt. The CLI also offers `revoke-sessions` and `disable`. Repeating `create` returns the existing account without changing its password. The dev CLI checks the environment and owned database before writing. The stop script preserves both database volumes and the signing key. Keep the key across routine restarts. See [local operations](local-dev.md).

For a public deployment, terminate HTTPS at the trusted Gateway and configure the exact public HTTPS origin. The supplied local Nginx listener serves HTTP. A TLS deployment needs a TLS listener with the trusted forwarded scheme and host derived from that listener, together with production secret provisioning. Keep Auth off untrusted networks and keep the signing key private.

## Future sign-in and authorization

`authenticateWithPassword` verifies a local credential. Password and Steam sign-ins share the same session and token issuance. FACEIT is a linked statistics source only. It cannot issue sessions or replace a login method. RBAC remains a separate task.

Services can verify access JWTs independently using an operator-distributed trusted public key and configured issuer/audience. Pin ES256 and check signature, key ID, token type, expiry, issued-at time and UUID claims. The existing verifier is in [tokens.ts](../apps/services/auth/src/tokens.ts). Distribute public keys through trusted configuration, and plan overlapping verification keys before introducing signing-key rotation. Treat headers or a user ID supplied separately by a client as untrusted. Local signature verification has no revocation feed, so a previously issued JWT can still verify offline until its expiry. `/me` checks live session and account state. Future sensitive operations that require immediate revocation need their own fail-closed server-side check.

## FACEIT in personal settings

1. Configure the [FACEIT Connect consent screen and OAuth client](https://docs.faceit.com/getting-started/authentication/oauth2/) in App Studio. Select Authorization Code with PKCE and allow `openid profile`. Register the exact public URL `<AUTH_ORIGIN>/api/v1/auth/faceit/callback` including scheme and port. Use HTTPS in production. The [Connect guide](https://cdn.faceit.com/third_party/docs/FACEIT_Connect_3.0.pdf) specifies one redirect URI per client. Use the registered origin during the entire flow. A different LAN or loopback address needs its own accepted registration and corresponding client configuration. This deployment uses one client pair at a time.
2. Set `FACEIT_CLIENT_ID` and `FACEIT_CLIENT_SECRET` for Auth. Set the [server-side key](https://docs.faceit.com/getting-started/authentication/api-keys/) `FACEIT_API_KEY` only for Anti-Cheat. Compose loads these from the ignored root .env. Allow the browser to visit accounts.faceit.com and load validated FACEIT avatar URLs. Auth uses api.faceit.com and Anti-Cheat uses open.faceit.com. No credentials in Web builds.
3. Deploy Auth migration `20261221220000_auth_faceit` before updating Auth, Anti-Cheat, Gateway and Web. It adds AuthFaceitLink and short-lived AuthFaceitFlow rows without changing existing credentials, users, Steam associations or sessions. The optional private `AUTH_FACEIT_DATA_ORIGIN` defaults to http://127.0.0.1:3003 for native development. Compose uses http://anti-cheat:3003. Keep this upstream trusted and internal.
4. Without Connect credentials, new links and replacements are disabled. Existing links remain readable and removable. Missing Data API access or a service outage does not block account management.

### API and ownership

The public prefix is `/api/v1/auth/faceit`. Only the callback accepts a query. All other requests use the current Who Ruined bearer session. Write requests require same-origin JSON.

- GET returns `auth-faceit@1` from Auth storage, including configuration state, nullable link, revision, verification time, comparison and the dated snapshot. There is no network call to FACEIT on GET.
- POST `/start` with `{revision}` (null for a new link) starts a ten-minute flow. A new start invalidates the previous one in that session. Auth binds state and the S256 verifier to the origin, account, session and expected revision. Only digests are stored in the database. The verifier travels in a host-only HttpOnly SameSite=Lax cookie, Secure in production.
- GET `/callback` consumes the request once. Auth uses the [published endpoints](https://api.faceit.com/auth/v1/openid_configuration), code exchange and authenticated UserInfo UUID. It discards tokens after use. The browser returns to About me with the opaque state. POST `/finish` with `{state}` requires the initiating active session and cookie. The old link survives cancellation, expiry, failed exchange and a uniqueness conflict. No account is created. POST `/unlink` with the current revision removes the binding and snapshot. A late refresh cannot overwrite a replacement.
- POST `/refresh` with the current revision requests a snapshot only when due. The settings panel checks local status every minute while open. A 15-second database lease coalesces concurrent refreshes. Successful snapshots and missing CS2 profiles are checked again after 30 minutes, partial data after five minutes, and failures after a minute. Navigation and account login do not wait for this call. No scheduled background import runs when settings are closed.

The private [Data API](https://docs.faceit.com/api/data/) projection `faceit-cs2@1` contains player UUID, nickname, avatar, SteamID64 if supplied, profile check time and nullable CS2 measurements. Current ELO and level come from the CS2 game entry. Lifetime fields include matches, wins, win rate, average K/D, average headshot percentage and longest win streak when supplied. Missing or invalid metrics stay null. Failed refreshes can leave a dated snapshot visible. No historical ELO attribution or merging into Who Ruined measurements takes place.

Only a verified Steam identity can yield MATCH or MISMATCH. A manual ID, stale or unavailable comparison gives UNKNOWN. A mismatch leaves both links intact and displays a warning. A public lookup by CS2 SteamID can locate a FACEIT profile for ban checks. It cannot prove account ownership and never creates a link. Future analytics consumers must respect the schema version, snapshot date and comparison status.

For manual acceptance, cancel once, link a fresh account, verify the external profile and timestamp, then compare matching, different and unverified Steam identities. Try replacing with an already linked UUID, replaying the callback and signing out mid-flow. Check a profile without CS2 and a temporary Data API outage. Finally replace and unlink, then verify password and Steam login still work.
