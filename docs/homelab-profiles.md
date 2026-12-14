# Profiles — a homelab-backed friend database

> **Status: spec only. Nothing here is implemented.** This document orients a later implementation.

A new, optional **Profiles** tab that shows a richer card for each friend — job, relationship status,
where they live, how you met, and so on — stored in a small database running on the user's homelab
rather than on the phone.

## 1. Why this needs a deliberate decision

[CLAUDE.md](../CLAUDE.md) and the README state three hard rules that this feature bends:

| Rule today | What Profiles needs |
|---|---|
| "There is no backend. No accounts, no server, no network calls." | A server and network calls to it |
| "A Friend is a name, a level, circles, a rhythm, notes, meetups. Nothing else." | Many more attributes per person |
| The only network exception is the dev-only WiFi sync, "not a feature of the app — do not grow it into one" | A second, user-facing exception |

The design below keeps the spirit of those rules instead of discarding them:

1. **Off by default.** A fresh install behaves exactly as today. No Profiles tab, no network code path
   running, no permission prompts.
2. **The core model does not change.** `Friend` stays a name and a rhythm. Profile data lives in a
   separate type, a separate store slice and a separate server. Rankings, notifications, Stats and
   the Orbit tab never read it.
3. **Only the user's own server.** One user-configured base URL, reached over their private network
   (Tailscale/WireGuard). No third-party services, no analytics, no outbound links.
4. **CLAUDE.md is updated as part of the work** (see [§11](#11-docs-to-update)) so the rule reads
   "no network calls *unless the user connects their own homelab*", rather than quietly becoming false.
5. **Do not reuse or extend the WiFi sync** (`lib/sync.ts`, `hooks/useLiveUpdate.ts`). It is a dev
   tool that pulls a build; Profiles is a data feature. Separate modules, separate permissions.

## 2. Goals and non-goals

**Goals**
- A **Profiles** tab with a fuller card per friend: job, relationship status and more (§4).
- Data survives phone loss/replacement and is reachable from more than one device.
- Works offline for reading; edits made offline sync later.
- The user owns the data end to end; the server is a single small container.

**Non-goals**
- Accounts, sign-up, multi-user or sharing. One owner, one server.
- Public internet exposure. Remote access is via VPN only.
- Replacing local storage for the existing model (friends, meetups, tiers, circles stay in
  `localStorage` and in the existing JSON export).
- Syncing meetups or rankings to the server (possible later; out of scope).
- Importing profile data from contacts or social networks.

## 3. Architecture

```
┌────────────── phone / browser ──────────────┐        ┌──────────── homelab ────────────┐
│ Orbit (React + Zustand)                      │        │  Caddy / Tailscale serve (TLS)  │
│  ├─ local store: friends, meetups…  (as now) │  HTTPS │            │                    │
│  └─ profiles slice ── lib/homelab.ts ────────┼───────▶│  orbit-api  (small HTTP service)│
│        (cache + outbox)                      │ tailnet│            │                    │
└──────────────────────────────────────────────┘        │  SQLite (or Postgres) volume    │
                                                        └─────────────────────────────────┘
```

- **Transport:** HTTPS over the tailnet. The server is never published to the public internet.
- **Server:** a single small service. Suggested: Node/TypeScript (same toolchain as the repo) or Go,
  with **SQLite** in WAL mode — one user, a few hundred rows, trivially backed up. Postgres is an
  alternative if the homelab already runs one; keep SQL portable.
- **Packaging:** `homelab/` directory at the repo root: `Dockerfile`, `compose.yaml`, `README.md`,
  `migrations/`. Not part of the Vite build; `just build` must be unaffected.
- **Identity of a person:** the app's `Friend.id` is `Date.now()+random` — unique enough locally but
  not a stable cross-device key. Add `Friend.uid` (UUIDv4) in a store migration and use it as the
  profile key (see §7.1).

## 4. Data model

One profile row per friend, keyed by `friend_uid`. Everything is optional except the key.

### 4.1 Core fields

| Field | Type | Notes |
|---|---|---|
| `friend_uid` | uuid, PK | Matches `Friend.uid` |
| `display_name` | text | Denormalised copy for readability in the DB; app name is authoritative |
| `job_title` | text | |
| `employer` | text | |
| `industry` | text | |
| `relationship_status` | enum + free text | `single`, `dating`, `partnered`, `married`, `separated`, `widowed`, `other`, `unknown` |
| `partner_name` | text | |
| `children` | text | Free text ("two kids, 4 and 7") |
| `city` | text | |
| `home_country` | text | |
| `birthday` | `YYYY-MM-DD` or `--MM-DD` | Year optional; parsed with `lib/dates.ts` rules, never raw `Date` |
| `how_we_met` | text | |
| `met_on` | `YYYY-MM-DD` | |
| `interests` | text[] | Free-form, same spirit as circles |
| `diet_allergies` | text | Useful for choosing a restaurant |
| `gift_ideas` | text | |
| `conversation_threads` | text | "Ask about the new job" — what to follow up on |
| `important_dates` | `{label, date, recurring}[]` | Anniversaries, moves, exams |
| `custom_fields` | `{key, value}[]` | Escape hatch so the schema never blocks the user |
| `private_notes` | text | Longer notes, distinct from `Friend.notes` |

### 4.2 Bookkeeping columns (every table)

`revision` (int, incremented on every write) · `updated_at` · `updated_by_device` · `deleted_at`
(soft delete, so deletions propagate to other devices).

### 4.3 Tables

- `profiles` — as above.
- `devices` — `id`, `name`, `token_hash`, `created_at`, `last_seen_at`, `revoked_at`.
- `audit_log` *(optional, phase 3)* — `profile_uid`, `field`, `old`, `new`, `at`, `device_id`.

### 4.4 Sensitivity

Relationship status, family and health-adjacent details (allergies) are sensitive information about
third parties. Therefore:
- The server runs on the tailnet only; disk encryption on the host is assumed (document it).
- Optional **client-side encryption** of free-text fields (phase 4) — see open question Q3.
- **Profile data is excluded from the normal JSON export** unless the user opts in, so a backup
  file shared for debugging never leaks it.
- Never log field values on the server; log only IDs and revisions.

## 5. Server API

Base path `/v1`. JSON only. All requests carry `Authorization: Bearer <device token>`.

| Method | Path | Purpose |
|---|---|---|
| `GET`  | `/v1/health` | Liveness + schema version; used by the "Test connection" button |
| `GET`  | `/v1/profiles?since=<revision>` | Delta pull: every profile with `revision > since`, including soft-deleted ones. Returns `{ profiles, serverRevision }` |
| `GET`  | `/v1/profiles/:uid` | One profile |
| `PUT`  | `/v1/profiles/:uid` | Upsert. Body carries `baseRevision`; `409` with the current server copy if it moved |
| `PATCH`| `/v1/profiles/:uid` | Partial update of named fields (smaller conflicts) with `baseRevision` |
| `DELETE`| `/v1/profiles/:uid` | Soft delete |
| `POST` | `/v1/devices` | Enrol a device using a one-time pairing code (§6) |
| `GET`  | `/v1/export` | Full dump for backups |

Conventions: ISO dates (`YYYY-MM-DD`), `409` carries the server version, `401` means re-pair,
validation errors are `422` with a per-field map. Request bodies capped (e.g. 64 KB).

## 6. Authentication and pairing

No accounts. One owner, several devices.

1. On the server, `orbit-api pair` prints a **one-time pairing code** (and a QR-able string
   `orbit://pair?url=…&code=…`), valid ~10 minutes.
2. In the app: Sidebar → *Homelab* → enter server URL + code (or scan). The app calls
   `POST /v1/devices` and receives a long random **device token**; the server stores only its hash.
3. The token is kept in **secure storage** on native (Keychain / Android Keystore, via a Capacitor
   secure-storage plugin), not in `localStorage`. On the browser build, fall back to `localStorage`
   and say so in the UI.
4. Revoking a device = `orbit-api revoke <device>`; the app handles `401` by showing "Reconnect".

Network-level protection (tailnet) is the first wall; the bearer token is the second.

## 7. Client design

Follow the existing layout in `frontend/src/` (see CLAUDE.md → Layout).

### 7.1 Foundation (types and store)

- `types/index.ts`: add `Profile`, `ProfileDraft`, `RelationshipStatus`, `ImportantDate`; add
  `'profiles'` to the `Tab` union. **Do not add profile fields to `Friend`.**
- `Friend.uid: string`. Store migration **v7**: assign `crypto.randomUUID()` to every friend lacking
  one. `createFriend` and `importData` must also assign it. Migrations must not clobber user settings.
- Persisted **connection settings** in the store: `homelabUrl`, `homelabEnabled`, `lastSyncRevision`.
  The device token is *not* in the store (§6). Bump `version` and add a `migrate` branch.
- A **separate Zustand store** `store/useProfiles.ts` for profile data, persisted under its own key
  (`orbit-profiles`) so the main store's shape, export and import are untouched. Holds:
  `profiles: Record<uid, Profile>`, an `outbox` of pending writes, `status`
  (`disabled | offline | syncing | ok | auth-error`).

### 7.2 Network layer

- `lib/homelab.ts` — the *only* module that calls `fetch`. Typed client over §5, 10 s timeout,
  maps errors to `offline | unauthorized | conflict | invalid`. Reads the URL and token; refuses to
  run while `homelabEnabled` is false.
- `hooks/useProfileSync.ts` — pulls on app start, on tab focus and on `online`; flushes the outbox
  with exponential backoff. No background polling timer.
- Concurrency rule: **per-field last-writer-wins** using `PATCH` + `baseRevision`; on `409` the
  client re-applies its own changed fields onto the fresh server copy and retries once, otherwise
  surfaces a "this changed elsewhere" prompt. A single user on few devices makes this adequate.

### 7.3 UI

- `components/ProfilesTab.tsx` — searchable list of friends with a compact profile summary; filters
  by circle (reuse `TagChip`) and "has no profile yet". Header shows sync state (icon only: ok /
  syncing / offline / reconnect).
- `components/ProfileCard.tsx` — the "more complete friend card": avatar, name, tier badge and the
  tier-coloured progress bar (reuse `Avatar`, `TierBadge`; colour from tier or `var(--accent)`),
  then job · employer, relationship status, city, birthday with "in N days", how we met, interests
  as chips, conversation threads, important dates, custom fields.
- `components/ProfileEditor.tsx` — form using `.input`, `.label`, `.btn`, `.card`. Phone-first:
  thumb-sized targets, single column, works at 360 px, no hover-only affordances.
- Entry points: Profiles tab, and a "Profile" button in `FriendDetail` that opens the same card.
  Opening a profile from the Timeline/Friends tabs goes through `UiContext` (`lib/ui.tsx`: add
  `openProfile(friend)`), as other modals do.
- Wiring a new tab touches, per CLAUDE.md: the `Tab` union, the list in `layout/Header.tsx` and the
  switch in `App.tsx`. The tab is **only listed in the header when `homelabEnabled`**.
- Sidebar → new **Homelab** section: enable toggle, URL field, pairing code entry, *Test
  connection*, last sync time, *Sync now*, *Disconnect* (clears token and cached profiles).
- Empty and error states: not configured (explain, link to the section), offline (show cached data,
  banner "read-only until reconnected" or queue edits), unauthorised ("Reconnect").
- Progress bars, not labels — do not introduce "Fresh/Due/Overdue" style grading on the card.

### 7.4 Native/platform

- **Cleartext/TLS:** use HTTPS (Tailscale `serve` or Caddy with a tailnet cert) so no cleartext
  exceptions are needed. If plain HTTP on the LAN is ever allowed, it must be a scripted Android
  `network_security_config` / iOS ATS exception scoped to the user's host, never global.
- `frontend/android/` and `frontend/ios/` are generated and gitignored. Anything native (secure
  storage plugin config, network security config) needs a re-applying script in `scripts/` plus a
  hook in the `add-platforms` recipe in the justfile — same pattern as `patch-permissions.sh`.
- Capacitor `server`/CORS: the API must send CORS headers for `capacitor://localhost` and
  `http://localhost` (Android) and the Vite dev origin `http://localhost:5174`.

## 8. Behaviour details

- **Linking:** profile ↔ friend via `uid`. Deleting a friend offers to delete the server profile too
  (default: keep it for 30 days as soft-deleted, so an accidental delete is recoverable).
- **Renames:** the app's name wins; `display_name` on the server is refreshed on next write.
- **Orphans:** a server profile whose `uid` no friend on this device has is listed under "On the
  server, not on this phone" with *Create friend* / *Delete* actions (supports a second device).
- **Birthday:** the card shows "in N days". A later enhancement may feed the weekly nudge; keep that
  out of v1 to preserve "profile data is never read by rankings".
- **Disconnect:** wipes token and cached profiles from the device; the server copy is untouched.

## 9. Delivery plan

Each phase is its own `feat/` branch, reviewed before merge (see CLAUDE.md git workflow).

| Phase | Branch | Content | Done when |
|---|---|---|---|
| 0 | `docs/homelab-profiles-decisions` | Resolve §12 open questions; update CLAUDE.md/README wording | Decisions recorded here |
| 1 | `feat/friend-uid` | `Friend.uid`, migration v7, import/create assign it | App behaves identically; existing data gains uids; `tsc` + `just build` pass |
| 2 | `feat/homelab-server` | `homelab/` service, SQLite schema, `/v1` API, pairing CLI, Docker compose, backup notes, API tests | `curl` walkthrough in `homelab/README.md` passes from another tailnet device |
| 3 | `feat/profiles-client-core` | `types`, `useProfiles` store, `lib/homelab.ts`, sync hook, Sidebar *Homelab* section | Pair, pull, edit via a temporary debug view, edit survives offline → online |
| 4 | `feat/profiles-tab` | `ProfilesTab`, `ProfileCard`, `ProfileEditor`, FriendDetail entry point, header wiring | Usable end to end at 360 px on a phone |
| 5 | `feat/profiles-hardening` | Orphans view, soft-delete recovery, export opt-in, secure token storage, optional audit log | Acceptance criteria in §10 all met |
| 6 *(optional)* | `feat/profiles-e2ee` | Client-side encryption of free-text fields | Server DB contains no readable sensitive text |

## 10. Acceptance criteria

- With the feature off (the default) there is **zero** network activity from Orbit and no visible
  change except the new Sidebar section.
- Rankings, Orbit tab, Stats, notifications and the JSON export are byte-for-byte unaffected by
  profile data.
- Pair a phone with a fresh server in under a minute; revoke it and the app prompts to reconnect.
- Edit on device A, see it on device B after a sync; conflicting edits to different fields both
  survive; same-field conflicts prompt rather than silently overwrite.
- Airplane mode: cards render from cache; edits queue and flush on reconnect.
- Disconnect removes the token and local profile cache.
- `npx tsc --noEmit` (from `frontend/`) and `just build` pass; `just apk` passes once native
  config is touched.

## 11. Docs to update

- **CLAUDE.md** — "There is no backend" paragraph (add the opt-in homelab exception and the rule that
  `lib/homelab.ts` is the only module allowed to call the network), the *The model* section
  (Profile is separate from Friend), the Layout table (new files), and the Tab list.
- **README.md** — feature section for Profiles, the "makes no network calls" sentence, a pointer to
  `homelab/README.md`.
- `homelab/README.md` — install, pairing, backup/restore, upgrade, tailnet/TLS setup.

## 12. Open questions

1. **Server language/DB:** Node + SQLite (matches repo tooling) vs Go single binary vs the homelab's
   existing Postgres?
2. **Remote access:** Tailscale, WireGuard, or Cloudflare Tunnel? Spec assumes Tailscale `serve`
   for TLS.
3. **Encryption:** is trusting the homelab disk + tailnet enough, or should free-text fields be
   end-to-end encrypted (passphrase on device, stored server-side only as ciphertext)? E2EE
   forbids server-side search and adds a "lost passphrase = lost data" failure mode.
4. **Browser build:** support it (dev only) or make Profiles native-only? Affects token storage
   and CORS.
5. **Field set:** is §4.1 right? Candidates to add/drop: pronouns, languages, social handles
   (links must stay non-clickable — no outbound links), photo (currently forbidden by the model).
6. **Should profile data ever influence the app** (birthday reminders in the weekly nudge)? The spec
   says no for v1.
7. **Meetups on the server:** keep local-only (spec) or sync everything later so the phone is not
   the only copy of the history?
8. **Per-field visibility:** hide sensitive fields (relationship status) behind a tap on shared
   screens?
