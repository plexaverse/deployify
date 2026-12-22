# Review — audit remediation, 2026-09-11

Everything below was written in one session, **without** the adversarial review agents
(you asked me to skip those). So treat this as *unreviewed work that compiles and passes
tests*, not as verified. That distinction has mattered in this audit: two earlier review
rounds found 7-of-9 and then 4-of-5 "finished" fixes were incomplete, including one of
mine that turned out to be dead code.

**Branch:** `main` · **Base:** `c764769^` (= `1069830`) · **Head:** `2630a4f`
**8 commits · 50 source files · +1198 / −117** (plus dependency and lockfile churn)

> **Corrected 2026-12-22.** A second pass over the code found that some claims below were
> wrong. They are fixed in place and marked *Corrected*. The new findings are in §12: read
> that first, because 12.1 was exploitable in production.

## Tree health

| Check | Before | After |
|---|---|---|
| Tests | 564 pass | **585 pass, 0 fail** (+21 new) |
| ESLint | 4 errors | **clean** |
| `tsc --noEmit` | clean | **clean** |
| `next build` | exit 0 | **exit 0** |
| `npm audit --omit=dev` | 60 vulns, 4 critical | **35 vulns, 2 critical** |

---

## How to review this

Per finding below: what was wrong, what changed, and **how to check it yourself**.
Fastest path is the "Verify" line — most are a single grep or a one-line reasoning check.

```bash
git log --oneline --reverse c764769^..HEAD     # the 8 commits
git diff c764769^ HEAD -- src                  # all source changes
```

Reviewing by commit is easier than by file — each commit is one coherent theme and its
message explains the reasoning.

---

# 1 · Production auth bypasses

### 1.1 `MOCK_DB=true` disabled authentication in production
**Was:** `getSession()` returned `MOCK_SESSION` — a fully-privileged enterprise admin —
whenever `MOCK_DB=true`, in **any** `NODE_ENV`. `src/proxy.ts` waved through every
dashboard route on the same condition. One stray env var on a Cloud Run revision served
an unauthenticated admin session to the internet.
**Now:** both require non-production. Production logs loudly and ignores the flag.
**Files:** `src/lib/auth.ts`, `src/proxy.ts`, `src/lib/auth.test.ts`
**Verify:** `grep -n "isProduction" src/lib/auth.ts src/proxy.ts` — the condition must
have a `NODE_ENV !== 'production'` term. 4 tests pin it.
**Risk:** none for dev (unchanged). If any *production* deployment was relying on
`MOCK_DB` to function, it will now correctly demand real auth.

### 1.2 Next.js proxy-bypass CVEs
**Was:** `next@16.2.4`, inside the vulnerable range for *"Middleware / Proxy bypass in App
Router applications"* and *"Middleware / Proxy redirects can be cache-poisoned"*.
`src/proxy.ts` is this platform's only edge auth gate, so a proxy bypass **is** an auth
bypass.
**Now:** `next@16.4.6`. (16.3.4 at first, which was not new enough, see §13.)
**Verify:** `npm audit --omit=dev --json | grep -c '"next"'` → 0.
**Risk:** a minor Next upgrade. tsc, lint, 585 tests and `next build` all pass. ⚠️ Worth a
manual smoke test of routing and the edge proxy before you trust it in production.

### 1.3 Session revocation did not exist
**Was:** the session cookie is a self-contained 7-day JWT. Logout only deleted the cookie
client-side; the token stayed valid for its full life. Removing someone from a team could
not cut their access either.
**Now:** per-user `sessionsRevokedAt` marker; tokens issued before it are rejected. Both
logout handlers revoke server-side.
**Files:** `src/lib/session-revocation.ts` (new), `src/lib/auth.ts`,
`src/app/api/auth/logout/route.ts`
**Verify:** read `isSessionRevoked()` — it must fail **open** on a lookup error and be a
no-op under `MOCK_DB`. 5 tests.
**Risk:** adds a Firestore read per user per minute (cached, `REVOCATION_CACHE_TTL_MS`).
No migration — a user with no marker behaves exactly as before. Kill switch:
`SESSION_REVOCATION_ENABLED=false`.
**⚠️ Trade-off to confirm:** revocation can take up to the cache TTL (60s) to propagate
across instances. Lower the TTL if that's not acceptable.

---

# 2 · Cross-tenant exposure

### 2.1 Ownership was derived from a free-text display name — 27 more sites
**Was:** the merge with main reintroduced `metadata.resourceName || storage.name.toLowerCase()`
in 27 places (sync ×15, remediation-utils ×6, logs, query, monitoring). Naming a connector
after a victim's instance pointed real operations at it.
**Now:** all go through `requireManagedResourceName()`, which **throws** rather than guessing.
**Verify:** `grep -rn "metadata?.resourceName as string) || " src/app/api src/lib` → only
`storage-validator.ts` (`|| ''`) should remain.

### 2.2 Two fallbacks resolved to the control-plane Firestore
**Was:** `clone` and `branch` fell back to `'(default)'` — Deployify's **own** database.
The clone path called `exportDocuments('(default)', gcsUri)` with a tenant-supplied GCS
URI: a full control-plane export.
**Now:** both require a server-written resource name.
**Verify:** `grep -rn "'(default)'" src/app/api` → no GCP-call sites.

### 2.3 Label-writing could steal ownership
**Was:** `syncResourceLabels()` derived its target from the display name while **writing**
`deployify-project-id` — the label every ownership check now trusts. A tenant could stamp
their own ownership onto another tenant's instance.
**Now:** refuses unless the connector has a server-written resourceName.
**Files:** `src/lib/gcp/labeling.ts`

### 2.4 Discovery listed every tenant's resources
**Was:** `isDiscoveryVisible()` short-circuited unless `GCP_DISCOVERY_SCOPE=owned`, which
was set nowhere and documented nowhere.
**Now:** scoped by default. **Carve-out:** unlabelled resources stay visible, because
orphan purge exists to find resources no connector claims. Only resources labelled for a
*different* project are hidden. `GCP_DISCOVERY_SCOPE=all` restores the old behaviour.
**⚠️ Check this one:** if orphan purge matters to you, confirm the carve-out is the
behaviour you want.

### 2.5 Service deletion only checked slugs
**Was:** `planServiceDeletion` consulted the ownership label **only on the contested
branch**, and contention compares project slugs only. `dfy-acme-pr-7` is not any project's
slug, so it looked uncontested and was deletable by whoever slugged themselves `acme-pr-7`.
**Now:** the label is authoritative for **every** candidate, via the same
`checkServiceClaim()` the deploy path uses.
**⚠️ Cost:** this makes one Cloud Run API call per candidate on delete, where the happy
path previously made zero. Bounded by services-per-project. `CLOUD_RUN_OWNERSHIP_LABEL_CHECK=false`.

### 2.6 Query comments had no tenant filter
**Was:** read by `queryId` alone; `queryId` is a URL segment.
**Now:** filtered by `projectId` too.
**🚨 DEPLOY NOTE:** needs the new composite index in `firestore.indexes.json`
(`projectId, queryId, createdAt`). **Deploy the index before or with this code** — without
it Firestore returns `FAILED_PRECONDITION` and comments break.
```bash
firebase deploy --only firestore:indexes
```
Backward compatible otherwise: the write path has recorded `projectId` since #494.

### 2.7 Legacy connectors were left unusable — verified adoption
**Was:** removing the display-name fallback left adopted/legacy connectors refusing every
infrastructure operation.
**Now:** `tryAdoptResourceName()` resolves the candidate and **asks GCP who owns it**.
Adoption succeeds only if the live resource carries this project's label. Wired into the
sync route, audited as `storage.resource_adopted`.
**Corrected 2026-12-22:** the first version also adopted resources with *no* label and
called that safe. It was not: the candidate name is a display name anyone can type, so a
tenant could adopt another tenant's unlabelled database. Unlabelled is now refused.
**Check:** look in the audit log for `storage.resource_adopted` entries written before this
fix, and confirm each one belongs to the project that adopted it.
**Verify:** `src/lib/gcp/resource-adoption.test.ts`.

---

# 3 · Role gates (viewers could mutate live state)

`checkProjectAccess` returns `allowed: true` for **any** team member, so membership alone
was never sufficient.

| Route | Was | Now |
|---|---|---|
| deployment rollback, project rollback | open to viewers | viewer refused |
| deployment alias (POST + DELETE) | open to viewers | viewer refused |
| dashboards PATCH + DELETE | open to viewers | viewer refused |
| env vars DELETE | the only handler in the route without a gate | viewer refused |
| remediation (per-connector + bulk) | see below | split by risk |

**Corrected 2026-12-22:** this table was not the whole list. Another 15 or so handlers were
still open to viewers (backup create/restore, branch, region migration, migrations and
rollback, schema sync, optimisation apply, session terminate, heal, alerts, project settings,
Cloud Armor). They are gated now, and `src/app/api/projects/role-gates.test.ts` fails if a
new mutating route forgets.

**Remediation gating is deliberately not blanket.** An earlier blanket owner/admin gate
locked out `member` — the **default invite role** — even for risks that only flip a
Firestore field, while the UI still rendered the FIX button. Now: viewers always refused;
owner/admin required only for the 12 risks in `PRIVILEGED_REMEDIATION_RISKS` that mutate
shared cloud state.
**⚠️ Check:** `grep -n -A14 "PRIVILEGED_REMEDIATION_RISKS" src/lib/gcp/remediation-utils.ts`
— confirm the split matches your intent.
**Note:** the dashboards **GET** deliberately has no viewer gate (reading is what a viewer
is for). *Corrected 2026-12-22:* the list route still had the guard on GET and none on POST.
Both are fixed and tested.

---

# 4 · Shared service-account IAM

**Was:** `broad_secret_access` hardcoded `revokeProjectRole(...secretmanager.secretAccessor)`
and `...admin` on the **shared platform SA**, bypassing the allowlist. Stripping those
breaks secret reads for every tenant at once.
**Now:** routed through `resolveRevocableRoles`, and `roles/owner`, `roles/editor` and both
secretmanager roles joined `projectIamAdmin` as **never auto-revocable**.

**🚨 This is the change most worth your judgement.** Consequence stated plainly: one-click
IAM hardening now **grants granular access but never revokes**. It reports honestly instead
of claiming a restriction it did not perform, and the badge is marked non-actionable so the
FIX button no longer appears (it used to be a dead loop — click, success toast, badge
unchanged next sync).

My reasoning: automated revocation of project roles on an account **every tenant shares**
is a platform-wide outage waiting to happen, triggerable from a tenant-facing button. The
real fix is per-tenant service accounts, which is an architectural change I did not attempt.
Operators can opt a role back in with `IAM_REMEDIATION_EXTRA_REVOCABLE_ROLES` or
`IAM_ALLOW_SELF_LOCKOUT_REVOKE`.

Three tests asserted the old revoke-by-default behaviour and now pin the safer semantics —
**check I inverted them correctly and didn't just make them agree with the code.**

---

# 5 · Cost and abuse

| Finding | Was | Now |
|---|---|---|
| `ssrf-proxy-6` | subdomain traffic returned **before** the rate limiter, so every unauthenticated page view drove a Firestore write + BigQuery insert, unmetered | limited per-IP before the rewrite, 429 + Retry-After. `PROXY_RATE_LIMIT_REQUESTS` (600/min), `PROXY_RATE_LIMIT_MODE=off` |
| `ai-cost-abuse-8` | `buildTimeout` only had to be > 0 → 24-hour Cloud Builds | capped at 3600s, `MAX_BUILD_TIMEOUT_SECONDS` |
| `reliability-races-7` | image prune omitted `force=true`, so **every** delete failed on tagged versions, and the response was never checked — a silent no-op while storage grew | sends `force=true`, logs deleted/failed |
| `reliability-races-6` | regional "migration" is a **clone**; the source kept running and lost its last reference, billing forever | recorded as `supersededResourceName`, audited, stays reclaimable |
| `reliability-races-8` | public collect rate-limit Map never pruned | expiry + 20k ceiling |
| `webhooks-billing-8` | provider API key secret never deleted with the connector | both secrets cleaned up |
| `ops-config-supply-8` | 6 unused prod deps carrying most advisories | removed |

**⚠️ 5.1 — the proxy rate limit is the change most likely to affect real users.**
*Corrected 2026-12-22:* until now the real limit was **100/min**, not 600: the code reported
600 in the header but enforced the API limit, and ignored `PROXY_RATE_LIMIT_REQUESTS`. It is
600 now. A busy tenant site behind one NAT could still hit that. Watch for 429s after deploy; raise
`PROXY_RATE_LIMIT_REQUESTS` or set `PROXY_RATE_LIMIT_MODE=off` if so.

**⚠️ 5.2 — removed dependencies:** `lighthouse`, `crypto-js`, `jsonwebtoken`, `next-auth`,
`cross-fetch`, `axios`. All had **zero** import sites (checked including dynamic imports;
`src/lib/performance/lighthouse.ts` is a local module that never imported the npm package).
**Verify:** `git show f9c48d7 -- package.json` and satisfy yourself none are needed.
This took `npm audit` from 60 vulns / 4 critical to 39 / 3, and removed the EBADENGINE
warning (lighthouse wanted node ≥22.19; the Dockerfile builds on node:20).

---

# 6 · Correctness and honesty

### 6.1 Analytics showed fabricated numbers as real
**Was:** `getAnalyticsStats()` substituted **randomly generated** visitors/pageviews when
the query returned empty **or threw**, with nothing marking them synthetic. A customer
reading "62 visitors today" on a dead project, or during an outage, had no way to know.
**Now:** payload carries `isPlaceholder`/`placeholderReason`; the dashboard renders a
"Sample data" banner saying which case it is. Figures unchanged, so no chart breaks.
**My view:** labelling is the minimum. Showing invented traffic numbers at all is a product
decision worth revisiting — real zeros would be more honest.

### 6.2 Stale project rendered under a new URL
**Was:** `fetchProjectDetails` had no failure branch, so a 403/404/500 left `currentProject`
pointing at the **previous** project — its settings rendered under the new project's URL,
with Save and Delete wired to it.
**Now:** cleared, reason recorded, page renders it with Retry instead of a blank screen.

### 6.3 Onboarding shown to existing customers
**Was:** a failed `/api/projects` left `projects` as `[]`, so the first-run "Welcome to
Deployify" screen appeared. **Now:** status checked, retryable error shown.

### 6.4 "Contact Sales" charged ₹15,000
**Was:** the Enterprise button called `onUpgrade('enterprise')` and opened a live Razorpay
charge at list price. **Now:** opens a mail draft (`NEXT_PUBLIC_SALES_EMAIL`).
**⚠️ Set `NEXT_PUBLIC_SALES_EMAIL`** — it defaults to `sales@deployify.io`.

### 6.5 Overlapping credential rotations revoked each other
**Was:** PlanetScale rotation deleted **every** `deployify-rotation-*` password except the
newest, so two overlapping rotations killed each other's live credential mid-flight.
**Now:** only reaps passwords older than `ROTATION_CLEANUP_GRACE_MS` (10 min), skips
unparseable names.

### 6.6 Razorpay webhook used the wrong secret
**Was:** verified with `RAZORPAY_KEY_SECRET`. Razorpay signs webhooks with a **separate**
dashboard secret. Either they were quietly set equal, or **every webhook has been rejected
and subscriptions have silently never activated**.
**Now:** reads `RAZORPAY_WEBHOOK_SECRET`, falls back to the key secret so existing
deployments keep working, logs an explicit diagnostic on failure.
**🚨 Please check which case you were actually in.** If webhooks were failing, there may be
paid customers who never got their tier.

### 6.7 Team invite was an open mailer
**Was:** `email` went to Resend as `to`, which accepts an **array**.
`{"email": ["a@x","b@y", ...]}` sent from your domain. **Now:** single valid address only.

### 6.8 Secret reveal was not audited
Every env-var mutation was audited; revealing the plaintext was not. Now logged as
`env.secret_revealed` (who, which key, when — never the value).

---

# 7 · CI and supply chain

**Was:** CI ran **no tests and no lint**. The only check anywhere was `npm run build`
inside the auto-merge workflow, so the 585 unit tests never executed in CI.
**Now:** `.github/workflows/ci.yml` — install + lint + typecheck + test + build, with
`permissions: contents: read` and `--ignore-scripts` (it runs on fork PRs). Its `npm ci`
also catches the lockfile drift that broke the Cloud Build image.

Also hardened, in the same pass:
- `contains(login, 'jules')` matched **any** account containing "jules" (`julesx`,
  `notjules`, `jules-attacker`) and that job **approves and auto-merges to main**. Exact
  logins only, and the PR must come from this repo, never a fork.
- it ran `npm install` on the PR's `package.json`, executing its lifecycle scripts in the
  runner. Now `npm ci --ignore-scripts`.
- `cron-auto-merge` used `gh pr merge --admin`, bypassing branch protection unattended.
  Removed.
- deleted stale `pnpm-lock.yaml` (Dockerfile uses `npm ci`; only `package-lock.json` is
  kept in sync).

**⚠️ The new CI will fail PRs that don't pass lint/tsc/tests.** That's the point, but it's
a workflow change for whoever is merging.

---

# 8 · Accessibility

The confirmation modal (project deletion, dropping tables, restoring backups) had no
dialog semantics, no focus management and no Escape handler. Added `role="dialog"`
`aria-modal`, `aria-labelledby`/`describedby`, initial focus, Tab focus trap, Escape,
backdrop click, restored focus, scroll lock.

**Not done:** type-to-confirm on destructive actions. The component already supports
`confirmDisabled`; wiring it into each call site is follow-up.

---

# 9 · New environment variables

All default to the safe/compatible value — **nothing here is required for the app to run.**

| Variable | Default | Purpose |
|---|---|---|
| `CSP_MODE` | `report` | CSP is **Report-Only** by default; `enforce` to block |
| `PROXY_RATE_LIMIT_REQUESTS` | `600` | per-IP limit on proxied tenant traffic |
| `PROXY_RATE_LIMIT_MODE` | on | `off` disables it |
| `MAX_BUILD_TIMEOUT_SECONDS` | `3600` | ceiling on tenant build timeout |
| `SESSION_REVOCATION_ENABLED` | on | `false` disables revocation checks |
| `REVOCATION_CACHE_TTL_MS` | `60000` | revocation lookup cache |
| `STORAGE_ADOPTION_ENABLED` | on | `false` disables verified adoption |
| `IAM_DB_TRUSTED_HOSTS` | empty | extra hosts the platform token may be sent to for IAM database login (§12.1) |
| `GCP_DISCOVERY_SCOPE` | scoped | `all` restores unscoped listing |
| `GCP_BYO_PROJECT_BLANKET_OWNERSHIP` | off | `true` restores the old whole-project grant |
| `CLOUD_RUN_SERVICE_CLAIM_MODE` | `enforce` | `monitor` / `off` |
| `ROTATION_CLEANUP_GRACE_MS` | `600000` | grace before reaping old rotation credentials |
| `RAZORPAY_WEBHOOK_SECRET` | falls back to key secret | **set this** |
| `NEXT_PUBLIC_SALES_EMAIL` | `sales@deployify.io` | **set this** |

Changed defaults: `STORAGE_METADATA_STRICT` now strips by default (`env.example` shipped
`false`, which disabled the guard — corrected), and `CLOUD_RUN_OWNERSHIP_LABELS` is on.

---

# 10 · Deliberately NOT changed

**X-Forwarded-For trust (`xss-frontend-sec-5`).** Rate limiters key on the leftmost XFF
entry, which the caller controls. The fix already exists — `resolveClientIp()` counts back
from the right by `TRUSTED_PROXY_HOPS` — but `RATE_LIMIT_MODE` defaults to `legacy`, which
uses the spoofable value.

I did not flip it. `TRUSTED_PROXY_HOPS` defaults to 1, meaning the **last** XFF entry. If
your Cloud Run service sits behind an external HTTPS load balancer, that last entry is the
**LB's IP — identical for every user** — which would collapse all traffic onto one bucket
and 429 everyone. I can't determine your XFF shape from the code.

**To decide it:** log `x-forwarded-for` on one production request, count the entries, set
`TRUSTED_PROXY_HOPS` to match, then set `RATE_LIMIT_MODE=enforce`. Tell me the shape and
I'll finish it.

**Also not done:**
- `injection-db-7` — no GST/tax on checkout, invoice pipeline is dead code. Tax logic is a
  business/compliance decision, not something I should invent.
- `observability-tests-8` — `errors` collection is write-only; no Sentry/APM. Needs a
  vendor choice.
- Type-to-confirm wiring (§8).
- Per-tenant service accounts — the real fix behind §4.

---

# 10b · 🚨 PENDING MIGRATION — run this before or with the deploy

I under-stated this in §2.7. There **is** a required migration, and skipping it degrades
live connectors.

### What
`metadata.resourceName` has only ever been written when a connector was **provisioned**.
Connectors created by adopting an existing instance, or with a bring-your-own connection
string, have never had it. Ownership no longer falls back to the display name, so ~19 code
paths now refuse without it: metrics, logs, guardrails, backups, export, import, clone,
query-insights, recommendations, and the Data Lab BigQuery/Spanner paths all return
409 `UNBOUND_RESOURCE`.

The sync route adopts lazily, but it is **user-triggered** — without this script the estate
only heals one connector at a time, as tenants happen to click Sync.

### Run it
```bash
npx tsx scripts/backfill-resource-names.ts            # dry run, writes nothing
npx tsx scripts/backfill-resource-names.ts --apply    # writes
# after checking an unlabelled instance in the GCP console:
npx tsx scripts/backfill-resource-names.ts --apply --approve=<projectId>/<storageId>
```

**If you already ran `--apply` with the old script**, it adopted unlabelled resources on the
display name alone. Check those adoptions by hand.

**Read the dry run before applying.** Adoption is verified against the live GCP ownership
label, never guessed:

| Case | Action |
|---|---|
| label matches this project | adopt |
| no label could be read | **REFUSE** + list, unless you approve it (*corrected 2026-12-22*) |
| label names a **different** project | **REFUSE** + report |
| two connectors resolve to one resource | **REFUSE** + report |

🚨 **A CONFLICT is a finding, not noise.** It means two connectors point at the same GCP
instance — exactly the cross-tenant condition this audit was about. Resolve those by hand.

### Not covered
`neon`, `supabase`, `planetscale`, `mongodb-atlas` — external providers with no GCP label
API. They are skipped and reported. Those types do not use the GCP paths above, so this is
expected, but confirm none of your tenants are affected.

### Other deploy-time items (not data migrations)
- **Firestore index** — `firebase deploy --only firestore:indexes` (§2.6). Blocking.
- **Cloud Run ownership labels** — existing services carry none. `checkServiceClaim` treats
  unlabelled as allowed, so nothing breaks; the protection simply is not active for them
  until their next deploy stamps a label. No action required, but the window is real.

### Confirmed NOT needing migration
`sessionsRevokedAt`, `supersededResourceName`, `isPlaceholder` — all optional; absent means
"old behaviour". Verified by reading each read-site.

---

# 11 · What I'd check first

0. **§10b the backfill migration** — required, and its dry run may surface cross-tenant
   conflicts.
1. **§6.6 Razorpay webhook secret** — if webhooks were silently failing, real customers may
   have paid and not been upgraded. This is the one with money attached.
2. **§2.6 Firestore index** — deploy it with the code or comments break.
3. **§4 IAM revocation now disabled** — confirm you accept that trade-off.
4. **§1.2 Next upgrade** — smoke-test routing and the edge proxy.
5. **§5.1 proxy rate limit** — watch for 429s.

## Honest caveat

585 tests pass, lint and tsc are clean, and the build succeeds — but that was also true of
the fixes the earlier review rounds tore apart. Green checks did not catch a guard reading
a field that never existed. Where I've marked ⚠️ or 🚨 above, those are the places my own
reasoning could be wrong and a second pair of eyes matters most.

---

# 12 · Second pass, 2026-12-22

Reviewed by hand, no agents. The serious findings were reproduced by running the code first,
and each fix has a regression test unless noted.

### 12.1 🚨 The platform's GCP access token could be read by a tenant
A connector whose connection string had `enable_iam_auth=true` and the tenant's own host was
sent the platform service account's live token as the database password. Clicking Sync was
enough. Reproduced with a fake Postgres server, which received the token.
**Now:** the token goes only to a Cloud SQL socket, and in our own GCP project only to the
instance that connector was provisioned with.
**Check:** any connector with `enable_iam_auth=true` and a host other than `/cloudsql/...`.
**Verify:** `src/lib/gcp/iam-connection.test.ts`

### 12.2 🚨 Five ways to claim another tenant's Cloud SQL instance
Client-settable metadata keys, an external replica's typed name, a made-up region suffix, the
same name in another GCP service, and a neon/supabase display name all counted as ownership.
Deleting an external replica could delete a real instance with that name.
**Verify:** `resource-ownership.test.ts`, `storage-metadata.test.ts`, `projects/storage-routes.test.ts`

### 12.3 Closing a PR could drop a real database
With a branch template that has no `{identifier}`, cleanup dropped the permanent database.
Now only a name carrying that PR's own `pr<number>` is dropped. Redis and MongoDB passwords
are no longer logged there.
**Verify:** `src/lib/branch-cleanup.test.ts`

### 12.4 Shell injection and data loss in ingestion
Database names went unescaped into a Cloud Build shell script. A dump supplied by the user was
deleted after import.
**Verify:** `ingestion.test.ts` covers the names. The dump deletion has no test of its own.

### 12.5 Tenant sites
- Only the last `Set-Cookie` was forwarded, which broke logins that set several.
- A tenant could plant a `deployify_session` cookie, or one scoped to the parent domain.
- `/api/v1/proxy/<slug>` on the dashboard's own host ran tenant HTML with dashboard access. It
  is now sandboxed.

**Verify:** `src/app/api/routes-regression.test.ts`. Also run end to end on the production build.

### 12.6 Smaller fixes
- Billing webhook: a failed order lookup returns 503 so Razorpay retries. It used to return
  200, and the paid upgrade was lost.
- `BLOCK_IP` accepts one public address only, and Cloud Armor failures are no longer silent.
- Migration status could read another project's build.
- One broken connector no longer stops the optimise cron for everyone. *No test.*
- Editing a provisioned connector that has no bound resource no longer returns 500.

### 12.7 Still open — needs a decision, not a patch
- **Accounts for apps and builds.** The code is there (§13), the switch-over is a manual step.
- **Redirect logins on `<slug>.` sites.** The proxy follows redirects itself, so a cookie set on
  a 302 is lost and the browser URL does not change. This is older than this work. Passing
  redirects through would fix it, but changes behaviour for every tenant site.
- ~~Firestore branch names~~ Done in §13.
- ~~Clone with data~~ Done in §13.
- **`default-waf-policy` is shared**, so one tenant's IP block applies to all.
- **Connection checks** refuse this machine and the metadata service, and log private addresses
  (`DB_ADDRESS_GUARD_MODE`).

---

# 13 · Third pass, branch `fix/security-hardening`

One commit per group, so each can be read or reverted on its own. 774 tests, tsc, lint, the
production build and `npm ci --dry-run` pass. New switches are explained in `env.example`.

| Commit | What | What users may notice |
|---|---|---|
| `f373f34f` | Names and regions are checked before they go into a Google Cloud address | nothing |
| `3e814e7e` | App code stays out of the build steps that have rights | first build after this has no cache |
| `95b1e32a` | Secrets are sent only to roles that may have them | viewers see placeholders |
| `0e2b8ec4` | Data Lab read-only mode is enforced by the database | roles with access rules can run saved queries only |
| `1ac7268e` | A connector's hold on a resource ends when it should | copies into another project need owner or admin and cannot manage the database; preview Firestore names are new |
| `b52a4f99` | Hard limits on paid resources | very large sizes are refused, Spanner stops at 3 nodes |
| `012cffa4` | Proxy for tenant sites | request bodies over 32 MB are refused |
| `27880724` | Webhooks reach the right project | pull requests from forks of strangers are not built |
| `98d2c5fe` | Packages | the unused image resizing address is off |
| `87d4db57` | Own accounts for apps and builds | nothing until switched on |
| `1a954893` | The encryption key can be changed | nothing until changed |
| `7580eb86` | Sign-up can be closed | nothing until switched on; the login page now shows errors |
| `05c65f58` | Cron names, CLI login, sign-out, storage buckets | an old CLI still works; a new CLI needs the new dashboard |

### Not tested on real Google Cloud
The changed build steps, Data Lab on a real database, Redis passwords, bucket checks and the
separate accounts were tested with stand-ins only. **After the first deploy:** deploy one small
app, open it, run one Data Lab query, and open one pull request.

### Manual steps, in this order
1. Deploy, then do the test above.
2. `scripts/setup-identities.sh`, one step at a time. It prints the commands; `APPLY=1` runs them.
3. Change the keys as described in `scripts/reencrypt-secrets.ts`.

### To go back
Each commit can be reverted. Without a new deploy: `COMPUTE_LIMIT_MODE=audit`,
`FORK_PR_PREVIEW_MODE=all`, `PROJECT_REPO_RESOLUTION_MODE=legacy`, or a higher
`STORAGE_HARD_LIMIT_*`.
