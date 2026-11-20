# BestForums Threat Model

Assessment date: 2026-11-19

## Executive summary

The most significant confirmed risks are that open registration conflicts with the intended invite-only service, any authenticated user can download archives containing every direct message and the full SQLite database, and the default LAN connection sends credentials and session tokens over unencrypted WebSockets. Resource exhaustion is also plausible because authenticated users can generate unbounded stored messages and archives without visible rate limits or retention. The Internet hosting guide recommends Caddy and `wss://`, but the live deployment was not available for inspection; severity for network interception depends on how each server is exposed.

## Scope and assumptions

- In scope: the Expo React Native client (`App.js`, `app.json`), Node LAN server (`server/index.js`), hosting instructions and proxy example (`docs/LAPTOP_SERVER.md`, `docs/INTERNET_HOSTING.md`, `deploy/Caddyfile.example`), and runtime persistence in SQLite and the archive directory.
- Out of scope: the Expo/Node supply chain, operating system and router security, physical access to host computers or phones, and any hosted services not represented in this repository.
- Confirmed context from the operator: servers are intended for both LAN and Internet use; registration should be limited to trusted invitees; direct messages should be private to participants, including with respect to archive downloads.
- Confirmed code behavior: registration has no invitation check; every signed-in user is authorized to create and download complete archives; the archive transcript collects all conversation groups. These are mismatches with stated intent.
- Deployment assumption: Internet deployments follow the documented Caddy/TLS setup and expose only TCP 443. This is recommended in documentation, not verified in a running environment. If port 3000 or `ws://` is exposed to an untrusted network, transport risk rises.
- No production configuration, firewall rules, actual invite process, user population, or data classification beyond private DMs was available. Dependency vulnerability status and native image decoder behavior were not assessed.

Open questions that could change ranking:

- Does every Internet deployment keep port 3000 unreachable from outside the host and route all users through Caddy?
- Is there an invitation mechanism outside this repository, or is registration currently open to anyone who reaches the service?
- Who is intended to receive full database backups, and how are those files protected after download?

## System model

### Primary components

- **Mobile client:** Expo/React Native app. It sends account credentials over HTTP, uses a bearer session token for HTTP endpoints, and sends the token in a WebSocket `auth` message. The token is stored with Expo SecureStore (`App.js`, `login`, `connect`; `server/index.js`, `SESSION_DAYS`).
- **Node server:** HTTP and WebSocket server, defaulting to `0.0.0.0:3000` (`server/index.js`, `host`, `server.listen`). It handles registration, login, profiles, archive access, posts, comments, votes, and chat.
- **Persistence:** SQLite contains user password salts/hashes, session token hashes, posts, and messages. Startup, daily, shutdown, and user-triggered archives are written to disk (`server/index.js`, `createArchive`, `dailyArchive`, `closeServer`).
- **Optional Internet proxy:** Caddy terminates HTTPS/WSS and forwards to `127.0.0.1:3000` in the example (`deploy/Caddyfile.example`).

### Data flows and trust boundaries

- Phone → server account endpoints: usernames/passwords over HTTP(S); bearer tokens on authenticated requests. No app-level TLS is present in the Node server; transport encryption depends on using HTTPS through the documented proxy. Most JSON bodies are capped at 16 KiB; profile image JSON is allowed up to 700 KiB (`server/index.js`, `readJson`, `/auth/profile`).
- Phone → server WebSocket: JSON auth, posts, comments, votes, and lobby/direct messages. Authentication is required before state access or changes, but the WebSocket server does not configure message-size limits, rate limits, or a schema validator (`server/index.js`, `wss`, connection message handler).
- Server → authenticated clients: recent shared posts and lobby messages plus direct-message groups filtered to groups containing that user (`clientState`, `directGroupIdsFor`).
- Authenticated client → archive API → host disk: an authenticated account can generate and download complete database and transcript archives. The archive transcript is assembled from all stored message groups (`createArchive`, `/archives`).
- Internet → optional proxy → server: Caddy is documented to provide TLS and proxy WebSockets; the example binds Caddy to a local upstream. If clients connect directly to the server over `ws://`, the traffic is unencrypted.

#### Diagram

```mermaid
flowchart LR
  A["Phone app"] -->|HTTP or WebSocket| B["Caddy TLS proxy"]
  B -->|Forwarded traffic| C["Node server"]
  A -->|LAN ws traffic| C
  C -->|Read and write| D["SQLite and archives"]
  E["Internet or local network"] --> A
```

## Assets and security objectives

| Asset | Why it matters | Security objective (C/I/A) |
|---|---|---|
| Direct messages and chat transcripts | Users expect direct messages to be private to participants; archives contain conversations for all users. | Confidentiality, integrity |
| User credentials and sessions | A password or active session can expose an account and its posts/messages. SQLite backups include password hashes and session token hashes. | Confidentiality, integrity |
| Account access policy | The operator intends trusted invitees, while the current server accepts self-registration. | Confidentiality, integrity |
| Forum posts, comments, and votes | Unauthorized edits or forged votes undermine community trust. | Integrity |
| SQLite database and archive storage | Unbounded writes and archives can fill host storage and stop the service. | Availability, integrity |
| LAN/Internet transport | Credentials, session tokens, and private messages cross the network. | Confidentiality, integrity |

## Attacker model

### Capabilities

- A person on the same Wi-Fi/LAN may observe or alter traffic when a client uses the documented `ws://` path, if the network allows device-to-device observation.
- An Internet user may reach the service if the operator exposes it through the documented public setup or otherwise forwards port 3000.
- Any reachable person can currently create an account, despite the stated invite-only intent. A malicious account holder can send authenticated WebSocket operations and call authenticated HTTP archive endpoints.
- A legitimate invitee or compromised account can attempt to read data, tamper with votes, or consume server resources.

### Non-capabilities

- The model does not assume remote access to the host filesystem, database files, Caddy configuration, or device SecureStore absent a separate host/device compromise.
- There is no evidence of browser cookie authentication; the app sends bearer tokens explicitly. Cross-site request forgery is therefore not treated as a primary risk.
- Global posts and the lobby are intended to be shared with server users. Their visibility to all authenticated users is not, by itself, a finding.

## Entry points and attack surfaces

| Surface | How reached | Trust boundary | Notes | Evidence (repo path / symbol) |
|---|---|---|---|---|
| Registration and login | HTTP POST | Network → server | Open account creation; login returns distinct unknown-user and wrong-password statuses; no throttling found. | `server/index.js:160-185`, `/auth/register`, `/auth/login` |
| Authenticated HTTP APIs | HTTP with bearer token | Client → server | Profile, users, archive listing/creation/download. Request body caps vary. | `server/index.js:187-230` |
| WebSocket connection and messages | WebSocket JSON | Client → server | Auth gates state and mutations; no explicit payload, rate, or schema limits. | `server/index.js:235-283` |
| Archive creation and download | Authenticated HTTP | Client → host filesystem and stored data | All signed-in users pass the same authorization check. | `server/index.js:138-158`, `212-230` |
| LAN transport | `ws://` from app or QR | Phone ↔ local network ↔ server | Default server QR uses `ws://`; Android cleartext traffic is enabled. | `server/index.js:10-11,285-290`; `App.js:84`; `app.json`, `usesCleartextTraffic` |
| Internet transport | `wss://` through Caddy | Internet ↔ proxy ↔ server | Documented recommended setup; actual proxy/firewall not inspected. | `docs/LAPTOP_SERVER.md:16-28`; `deploy/Caddyfile.example:1-7` |

## Top abuse paths

1. **Read private conversations:** attacker reaches the server → creates an account because registration is open → requests an archive using that account’s bearer token → downloads the `.chat.json` transcript containing all conversation groups, including other users’ DMs.
2. **Obtain password material:** attacker creates/signs into an account → downloads a full SQLite archive → extracts password salts and scrypt hashes → attempts offline password guessing without further server rate limits.
3. **Intercept an account on an untrusted LAN:** attacker can observe or alter local network traffic → victim uses `ws://` → attacker captures the password during login or the bearer token sent in WebSocket auth → attacker impersonates the user until logout or session expiry (default 30 days).
4. **Exhaust a public or shared server:** attacker registers/signs in → repeatedly posts large or numerous chat/post payloads or requests archives → SQLite and daily/manual archive files grow, while each accepted WebSocket operation triggers state broadcasts → service or host disk becomes unavailable.
5. **Forge votes:** signed-in attacker sends a `vote` message with a target post ID and arbitrary `voters` array → server replaces the stored array without checking ownership or vote identity → displayed poll/vote counts become untrustworthy.
6. **Enumerate account names:** remote attacker submits candidate usernames to `/auth/login` → receives `404` for absent names and `401` for existing names with a wrong password → builds a list for targeted password guessing or impersonation attempts.

## Threat model table

| Threat ID | Threat source | Prerequisites | Threat action | Impact | Impacted assets | Existing controls (evidence) | Gaps | Recommended mitigations | Detection ideas | Likelihood | Impact severity | Priority |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| TM-001 | Untrusted reachable user; malicious account holder | Attacker can reach server and create an account. Internet exposure is conditional on operator deployment. | Open registration gives any reachable person an account; any authenticated account can list, create, and download complete archives. The transcript includes all DMs; the database snapshot includes password salts/hashes. | Private conversations are disclosed; password hashes can be guessed offline and then used to take over weak-password accounts. This directly violates the stated invite-only and DM-privacy goals. | DMs, credentials, sessions, account access | Passwords are stored as scrypt hashes, not plaintext (`server/index.js:61,171-173`). Archive endpoints require a valid session (`server/index.js:212-230`). | Registration has no invite check (`server/index.js:163-174`). Archive authorization checks only that a session exists; it does not check a role or scope. `createArchive` includes every conversation (`server/index.js:138-149`). | Require invitations or admin approval before creating accounts. Restrict complete database archives to a separately authorized administrator; provide user-scoped exports. Exclude DMs and password/session tables from community exports. Keep password hashes out of any downloadable user archive. | Audit account creation and archive generation/downloads with account ID, source IP, and archive ID; alert on archive volume or unusual frequency. | High if Internet-reachable; medium on a controlled LAN, because account creation is still open to network users. | High: direct disclosure of private messages plus offline password attack. | high |
| TM-002 | Nearby network attacker or Internet-path attacker | Victim uses `ws://` on a network the attacker can observe/alter. Public Internet use over `ws://` is not recommended but accepted by the app. | Observe or modify plaintext login and WebSocket traffic; capture credentials or the 30-day bearer session token. | Account impersonation and access to posts, chats, DMs, and archives. | Credentials, sessions, all user data | `SecureStore` stores the token on the phone; docs recommend Caddy TLS and `wss://` for Internet use (`App.js`, login; `docs/LAPTOP_SERVER.md:16-28`). | The default server/QR uses `ws://`; app accepts both `ws://` and `wss://`; Android cleartext is enabled (`server/index.js:10-11,285-290`; `App.js`, `connect`; `app.json`). No TLS exists in the server process itself. | Require `wss://` for Internet addresses and make insecure LAN mode an explicit trusted-network choice with a clear warning. Consider a VPN or TLS for shared/untrusted Wi-Fi. Ensure public routing exposes only the TLS proxy, as the guide says. | Log and alert on unexpected direct public connections or non-TLS deployment; provide clients a visible connection security indicator. | Medium: passive interception usually requires local network position; Internet interception depends on insecure configuration. | High: captured credentials/session allow account takeover. | high |
| TM-003 | Remote or local unauthenticated attacker; authenticated spammer | Service is reachable. A malicious registered user can use all WebSocket write operations. | Repeated login/registration attempts consume synchronous scrypt CPU; an account can spam posts/messages and create archives. Every accepted WebSocket message broadcasts recent state; automatic archives also run at startup, daily, and shutdown. | Server CPU/disk exhaustion can make the forum and host unavailable; storage includes potentially sensitive archives. | Service availability, SQLite, archives | HTTP JSON bodies are capped (16 KiB by default, 700 KiB for avatar) (`server/index.js:83-86,197`). | No rate limiting, per-user quotas, archive retention, explicit WebSocket message-size cap, or stored-history cap was found. `max_page_count` is set extremely high (`server/index.js:27`); these are not practical quotas. | Add per-IP and per-account limits for auth, writes, and archive generation. Configure a small WebSocket `maxPayload`; validate operation schemas and field lengths; set quotas/retention for messages, posts, avatars, and archives; bound concurrent connections and queue/broadcast work. | Track rejected requests, auth attempts, bytes/messages per account, archive growth, database size, and broadcast latency; alert on thresholds. | Medium: requires sustained requests; easier if Internet-reachable or registration stays open. | High: can exhaust a single-host service and its disk. | high |
| TM-004 | Authenticated user | Attacker has any valid account. Open registration makes this prerequisite easier than intended. | Send a `vote` message for another user’s post with a forged/replaced `voters` array. | Vote totals can be overwritten, removed, or inflated; users cannot rely on poll results. | Post integrity and community trust | Post edits and deletes check that the post author matches the authenticated user (`server/index.js:263,265`). | Vote handling only checks that the post exists and `voters` is an array; it does not bind a vote to the authenticated user or validate changes (`server/index.js:266-269`). | Replace client-supplied voter arrays with a server-side vote operation keyed by authenticated user ID. Enforce allowed choices and uniqueness in a normalized table or equivalent server-side data structure. | Record vote changes by account/post and alert on unusually large or repeated changes. | High: any signed-in client can send this protocol message. | Medium: poll integrity and trust are affected, but it does not directly expose credentials or private content. | medium |
| TM-005 | Remote username enumerator | `/auth/login` is reachable; no account is required. | Submit candidate usernames and distinguish `404` (no account) from `401` (account exists). Then target known users with password guessing. | Helps focus credential attacks against valid users; no direct compromise without a weak/reused password. | Account credentials and access | Passwords are scrypt-hashed and comparison uses `timingSafeEqual` (`server/index.js:61,181-184`). | Login response reveals account existence (`server/index.js:179-183`); no login throttling or lockout was found. | Return the same status and message for unknown user and wrong password. Add escalating per-IP/account rate limits and monitoring; retain timing-safe comparison for both paths. | Log failed logins without storing submitted passwords; alert on repeated failures or username sweeps. | Medium: endpoint is public when the server is reachable; candidate names can be automated. | Medium: it enables targeted guessing but not a direct bypass. | medium |

## Criticality calibration

- **Critical:** remote unauthenticated code execution through the HTTP/WebSocket input paths, or unauthenticated access to the complete database and all user data. These are examples of critical impact, not confirmed findings in this review.
- **High:** broad disclosure of private DMs or credentials, account takeover, or sustained server/disk outage. Examples: TM-001 archive exposure, TM-002 intercepted sessions, TM-003 resource exhaustion.
- **Medium:** integrity loss or targeted attacks that require a reachable service/account but do not directly grant broad access. Examples: TM-004 vote forgery and TM-005 account enumeration; TM-003 may be medium-likelihood but high-impact.
- **Low:** limited metadata exposure with little user harm. Examples include the unauthenticated `/` response reporting client/post counts and the authenticated `/users` response exposing usernames and avatars to server members (`server/index.js:205-210`); these are expected or low-sensitivity community metadata unless the operator classifies them as private.

## Focus paths for security review

| Path | Why it matters | Related Threat IDs |
|---|---|---|
| `server/index.js` | Registration, bearer sessions, archive authorization/content, WebSocket authorization and mutation rules, persistence, and rate limits all converge here. | TM-001–TM-005 |
| `App.js` | Chooses `ws://` or `wss://`, sends login credentials/session tokens, and constructs archive actions. | TM-001, TM-002 |
| `app.json` | Android explicitly permits cleartext traffic; confirm whether this is needed for the intended LAN mode and how it is constrained. | TM-002 |
| `deploy/Caddyfile.example` | Documents the optional TLS reverse-proxy boundary; deployment must keep the upstream port private. | TM-002, TM-003 |
| `docs/LAPTOP_SERVER.md` | Defines expected invite, LAN, Internet, router, and backup practices; currently describes account creation without invitation controls. | TM-001–TM-003 |
| `docs/INTERNET_HOSTING.md` | Recommends exposing only port 443 and using `wss://`; actual deployments should be checked against this. | TM-002, TM-003 |

## Notes on use

- This report reflects repository behavior and the operator-provided intent; it is not a penetration test or a review of a running deployment.
- **Confirmed** means the behavior is directly present in the checked-in code/configuration. **Conditional** means impact depends on network exposure, firewall/proxy setup, or real-world account trust.
- Plain-language terms: a **bearer token** is a secret that grants access to whoever possesses it; **TLS** encrypts and authenticates network traffic (used by HTTPS/WSS); **offline password guessing** means testing guesses against a stolen password hash without contacting the server; **rate limiting** caps repeated actions to slow abuse.
- Quality check: HTTP endpoints, WebSocket messages, client transport, persistence/archive files, and the documented proxy boundary are covered. Runtime behavior is separated from build/development tooling. Unknown deployment details are marked above. Dependency audit and host hardening remain unverified.
