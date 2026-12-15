# Readest self-host fork

Branch `selfhost` = an upstream release tag + a small patch series + one generated commit.

```
vX ── selfhost: patches (hand-written) ── selfhost: tooling (this folder) ── selfhost: apply identity (generated)
```

`git log --oneline vX..selfhost` lists the whole fork. Patches:

| Patch | What |
| --- | --- |
| web origin | `READEST_WEB_BASE_URL` reads `NEXT_PUBLIC_WEB_BASE_URL`; deep-link parsing and layout metadata use it |
| `.env.production` | non-secret build defaults: base URLs, `NEXT_PUBLIC_SELF_HOSTED`, updater off, PostHog off, OAuth buttons hidden on web |
| auth providers | `NEXT_PUBLIC_AUTH_PROVIDERS` picks the OAuth buttons (unset = all, as upstream) |
| koplugin | sync/auth base URLs, default `supabase_url`, self-update disabled |
| KOSync default | `NEXT_PUBLIC_KOSYNC_SERVER_URL` (Dockerfile build arg, web image only) sets the default KOSync server; unset = upstream. Unconfigured saved settings are migrated in `settingsService.ts` |
| upgrade UI | Upgrade menu item, post-OAuth redirect to `/user`, and the plan cards, the plan pill, and Redeem Gift Card on `/user` are hidden when `isSelfHosted()`; paywall gates are unchanged |
| native Apple sign-in | removed on iOS/macOS (plugin, macOS command, JS bridge); web Apple OAuth unchanged |
| native IAP | `hasIAP` is false in native builds when `isSelfHosted()`: no StoreKit calls, no Restore Purchase button |
| native quotas | `getStoragePlanData` / `getTranslationQuota` also read `NEXT_PUBLIC_*_FIXED_QUOTA`; `.env.tauri` bakes in the stack values (native has no `/runtime-config.js`) |
| native storage type | `getStorageType()` also reads `NEXT_PUBLIC_OBJECT_STORAGE_TYPE` (`.env.tauri`: `s3`), so cloud book file names match the web |
| iOS plist | `ITSAppUsesNonExemptEncryption=false` |
| `selfhost/` | this folder (new files only) |
| identity (generated) | `python3 selfhost/rename.py`: bundle ID `com.hobbithomeschool.readest`, team `52D9QF648D`, `applinks:readest.mndlr.com`, CarPlay, applesignin entitlement and Google Drive scheme removed. Never rebased: drop and re-create it after every merge. |

## Secrets

None in git. The Supabase anon key is supplied at build time:
- web image: build arg `NEXT_PUBLIC_SUPABASE_ANON_KEY`, or the server runtime variable `SUPABASE_ANON_KEY`;
- native: `apps/readest-app/.env.production.local` (see `env.native.example`);
- KOReader: stamped into a temp copy by `selfhost/koplugin/build.sh`.

If no anon key is given, the app falls back to Readest Cloud's key. Always check that the key name is present.

## Files here

- `rename.py` — identity rename. Idempotent. `--check` exits 1 if anything is left to change. Touches Apple files only (no Android).
- `koplugin/build.sh` — builds `Readest-<version>-selfhost-1.koplugin.zip` with our anon key (needs `zip`, `node`, `python3`).
- `env.native.example` — native build variables (names only).

KOReader devices that already ran the upstream plugin: delete the `readest_sync` entry in `settings.reader.lua` (or sign out in the plugin) before first use, so the new defaults apply. The plugin's self-update is disabled on purpose.

## Upstream merge routine

Per new upstream release tag `vX`:

1. `git fetch upstream --tags && git checkout -b selfhost-vX vX`
2. Cherry-pick the patch commits (everything between the old tag and the generated identity commit; the generated commit is left out):
   `git cherry-pick <old-tag>..<last-tooling-commit>`. Resolve conflicts.
3. `git submodule update --init --recursive`
4. Re-audit phone-home and env names:
   - `git grep -n -E "web\.readest\.com|node\.readest\.com|download\.readest\.com" -- apps/readest-app/src ':!**/__tests__/**'`
   - `git grep -ho "NEXT_PUBLIC_[A-Z0-9_]*" apps/readest-app/src | sort -u`
   - check `context/PHContext.tsx` and the updater code (`services/nativeAppService.ts`, `hasUpdater`).
5. `python3 selfhost/rename.py`, then commit as `selfhost: apply identity (generated)`. It fails if upstream added an Apple file that still has an old ID: add the file to `ID_FILES`.
6. Compare entitlements and `project.yml` with the old tag: `git diff <old-tag> vX -- apps/readest-app/src-tauri/gen/apple apps/readest-app/src-tauri/*.plist`. A new capability or extension means new Apple portal work.
7. Run tests (`pnpm --filter @readest/readest-app test`, typecheck, lint). Push `selfhost-vX`, then move `selfhost`: `git push --force-with-lease origin selfhost-vX:selfhost`. Keep the old branch for rollback.
8. Rebuild the web image first (DB migrations ship with it), then iOS/macOS, then the KOReader zip.

Notes:
- Do not install the official Readest app on a device that has ours: the `readest://` scheme is shared.
- TestFlight builds expire after 90 days. Rebuild at least every ~80 days.
- Anon key or JWT secret rotation means rebuilding every native app and the KOReader zip.
- AGPL: the public `selfhost` branch (including this folder) is the source offer.
