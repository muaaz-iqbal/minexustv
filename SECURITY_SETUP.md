# Mizanflix Cinema — Security, Admin Provisioning & Migration Guide

This guide documents **owner-only** setup steps for securing **Mizanflix Cinema** (formerly Mizanflix Cinema) without storing secrets in code, GitHub, chat, or publicly readable Firebase paths.

> **IMPORTANT:** Do NOT deploy rules or modify production Firebase data until you have reviewed the preview deployment and taken a backup export.

---

## 1. Provision the Owner Admin Account (`MIZANFLIX.ADMIN@GMAIL.COM`)

Admin authorization is **strictly UID-based** (`/admins/{uid}: true` in Firebase RTDB + verified Firebase Auth token). Checking an email string on the client alone is **never** trusted.

1. Open **Firebase Console → Authentication → Users** (project: `minexustvs`).
2. Create or verify the owner account for **`MIZANFLIX.ADMIN@GMAIL.COM`** with a strong, unique password (**never reuse any previously shared password**).
3. Copy the account's **User UID** (e.g., `AbC123...`).
4. Open **Firebase Console → Realtime Database → Data**.
5. Under `/admins`, add:
   ```json
   {
     "<OWNER_UID_FROM_STEP_3>": true
   }
   ```
6. **Strongly Recommended — Enable Multi-Factor Authentication (MFA):**
   - Enable **SMS or TOTP MFA** in Firebase Console → Authentication → Multi-factor authentication (or Google Cloud Identity Platform) and enroll the owner account.
7. **Rotate password immediately** if it was ever typed in a non-private channel.

---

## 2. Move `TMDB_API_KEY` Out of Public Firebase RTDB (Critical Security Fix)

Currently in live RTDB, `app_config/tmdb_api_key` is publicly readable because `app_config/.read` is `true`.

### Safe Zero-Downtime Migration Steps:
1. Open **Vercel Dashboard → Project `mizanflixtv` → Settings → Environment Variables**.
2. Add the server-side environment variable (name only; paste your key in Vercel UI):
   - `TMDB_API_KEY` (Production, Preview, Development)
   - Optional: `GROQ_API_KEY` (if using server-side AI proxy)
   - Optional: `FIREBASE_DATABASE_URL` (defaults to `https://minexustvs-default-rtdb.asia-southeast1.firebasedatabase.app`)
   - Existing: `FCM_SERVICE_ACCOUNT_JSON` (keep as-is)
3. Redeploy Vercel so `/api/releases` uses `process.env.TMDB_API_KEY`.
4. Verify in **Admin Control Room → System Health & Audit → Run Live Checks** that `Release Calendar Provider (TMDB)` reports:
   > `Reachable (...) using server-side env var TMDB_API_KEY`.
5. Only AFTER confirming step 4, delete `app_config/tmdb_api_key` (and `app_config/groq_api_key` if present) in Firebase Console → Realtime Database, and rotate your TMDB key if it was ever exposed.

---

## 3. Deploy & Roll Back Candidate Firebase RTDB Rules (`database.rules.json`)

### Before Deploying:
1. Export a backup of current live rules from **Firebase Console → Realtime Database → Rules** (copy into a local safe file `database.rules.backup.json`).
2. Download a database backup from **Admin Control Room → App Config & Backups → Export Backup JSON** (or Firebase Console → Export JSON).

### Deploy Candidate Rules (Owner Action Only):
- **Option A (Firebase Console):** Paste `database.rules.json` into Realtime Database → Rules → **Publish**.
- **Option B (Firebase CLI):**
  ```bash
  firebase login
  firebase use minexustvs
  firebase deploy --only database
  ```

### Rollback Procedure:
- In Firebase Console → Realtime Database → Rules → **History**, select the previous version and click **Restore**, OR run `firebase deploy --only database` after restoring `database.rules.backup.json`.

---

## 4. What the Candidate `database.rules.json` Hardens

| Path | Old Risk | New Protection |
|------|----------|----------------|
| `users/$uid` | Cascading `.write` allowed self-forgery of `stats`, `points`, `referredBy` | Child-scoped `.write` only on `profile`, `watchlist`, `history`, `likedSongs`, `musicHistory`, `reminders`, `preferences`; `stats` bounded & validated |
| `users/$uid/stats/referralCount` | Any authenticated user could overwrite any other user's referral count | Admin-only write |
| `leaderboard/$uid` | Any user could write arbitrary fake `points` or PII (`email`) | Bounded `points` (0..1000000), monotonic increase, `email`/`phone` explicitly rejected |
| `analytics/daily/$day/summary` & `analytics/totals` | Any signed-in/anonymous user could overwrite/delete global aggregates | Admin-only write; authenticated clients can append write-once `events/$eventId` |
| `adAnalytics/(loads|errors)` | Unauthenticated write flood | Authenticated append-only entries with payload bounds; admin-only reads and entry deletes |
| `serverHealth/$id` | Any user could wipe or fake server health stats | Incremental `ok`/`fail` counters (`+1` only), admin-only delete |
| `private_config` | N/A | Admin-only read/write for sensitive configuration |
| `release_overrides`, `seasonal_events` | N/A | Public read, strict schema-validated admin-only write |
| `admin_audit_logs` | N/A | Admin read, append-only write (`!data.exists()`), never deletable by client |
