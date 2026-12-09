# Vercel (frontends)

Four static surfaces:

| Project | Root / output | Config |
| --- | --- | --- |
| Planner (agent shell) | `sites/coordinator` | `apps/coordinator/vercel.json` → copied to site |
| Museum + staff | `sites/museum` | `deploy/vercel/museum.json` |
| Cafés | `sites/cafes` | `deploy/vercel/cafes.json` |
| Staff-only (optional) | `apps/venue-site` dist | `apps/venue-site/vercel.json` |

All configs rewrite `/api/:path*` → `https://<Cloud Run host>/api/:path*`.

## 1. Set production origins (before agents:build)

After Cloud Run is up, put **HTTPS** values in `.env` (or export in the shell). Examples:

```bash
export PUBLIC_API_BASE_URL="https://accessrelay-api-xxxxx-uc.a.run.app"
export ACCESSRELAY_API_HOST="accessrelay-api-xxxxx-uc.a.run.app"   # optional; derived from URL if omitted

export PUBLIC_COORDINATOR_ORIGIN="https://plan.yourdomain.com"
export PUBLIC_MUSEUM_ORIGIN="https://museum.yourdomain.com"
export PUBLIC_CAFES_ORIGIN="https://cafes.yourdomain.com"

# Staff editor (museum /staff) — baked into the Vite bundle at agents:build time
export VITE_SUPABASE_URL="https://YOUR_PROJECT.supabase.co"
export VITE_SUPABASE_PUBLISHABLE_KEY="YOUR_SUPABASE_PUBLISHABLE_KEY"
# Or rely on SUPABASE_URL + SUPABASE_PUBLISHABLE_KEY already in .env
```

`pnpm agents:build` will:

- Point the coordinator funded router at `$PUBLIC_API_BASE_URL/api/v1/inference/v1`
- Rewrite partner tools / `allowed_peers` to `$PUBLIC_MUSEUM_ORIGIN` and `$PUBLIC_CAFES_ORIGIN`
- Build museum staff with `VITE_SUPABASE_*` (falls back to `SUPABASE_*`)

## 2. Build sites + substitute Vercel API host

```bash
# From repo root, with the exports above loaded
pnpm agents:build
pnpm hosting:prepare --production   # replaces ACCESSRELAY_API_HOST; requires https PUBLIC_* 
pnpm hosting:check                  # optional: fail if placeholders remain
```

`hosting:prepare` updates:

- `apps/coordinator/vercel.json`
- `apps/venue-site/vercel.json`
- `deploy/vercel/museum.json`
- `deploy/vercel/cafes.json`

and copies them to `sites/{coordinator,museum,cafes}/vercel.json`.

Do **not** commit the substituted host unless you intend to pin production in git. Re-check out the placeholders after deploy if needed:

```bash
git checkout -- apps/coordinator/vercel.json apps/venue-site/vercel.json deploy/vercel/museum.json deploy/vercel/cafes.json
```

## 3. Create Vercel projects

```bash
npm i -g vercel   # once
vercel login
```

### Museum

```bash
cd sites/museum
vercel link   # create project e.g. accessrelay-museum
vercel --prod
# Custom domain: museum.yourdomain.com
```

### Cafés

```bash
cd sites/cafes
vercel link   # accessrelay-cafes
vercel --prod
# Domain: cafes.yourdomain.com
```

### Coordinator (planner agent shell)

```bash
cd sites/coordinator
vercel link   # accessrelay-plan
vercel --prod
# Domain: plan.yourdomain.com
```

### Optional: apps/coordinator React SPA

If you deploy the Vite React planner instead of / as well as the agent shell:

```bash
cd apps/coordinator
# Vercel env:
#   VITE_API_BASE_URL = https://accessrelay-api-xxxxx-uc.a.run.app
vercel --prod
```

### Optional: apps/venue-site alone

```bash
cd apps/venue-site
# Vercel env (build-time):
#   VITE_API_BASE_URL
#   VITE_SUPABASE_URL
#   VITE_SUPABASE_PUBLISHABLE_KEY
vercel --prod
```

## 4. Vercel project env vars (per frontend)

Frontends do **not** need API secrets. Set:

| Variable | Where | Value |
| --- | --- | --- |
| (none required for static `sites/*` if rewrites already substituted) | — | API host is in `vercel.json` after `hosting:prepare` |
| `VITE_API_BASE_URL` | `apps/coordinator` / `apps/venue-site` builds | same as `PUBLIC_API_BASE_URL` |
| `VITE_SUPABASE_URL` | staff builds | Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | staff builds | publishable/anon key only |

## 5. Wire custom domains + re-deploy API CORS origins

1. Attach `plan.` / `museum.` / `cafes.` domains in each Vercel project.
2. Update Cloud Run env to the **final** HTTPS origins (must match browser `Origin` exactly):

```bash
gcloud run services update accessrelay-api --region YOUR_REGION \
  --update-env-vars PUBLIC_COORDINATOR_ORIGIN=https://plan.yourdomain.com,PUBLIC_MUSEUM_ORIGIN=https://museum.yourdomain.com,PUBLIC_CAFES_ORIGIN=https://cafes.yourdomain.com
```

3. Rebuild agents once domains are final (`pnpm agents:build && pnpm hosting:prepare --production`) and redeploy the three `sites/*` projects so partner tool URLs match.

## 6. Supabase Auth redirect URLs

In Supabase Dashboard → Authentication → URL configuration, allow:

- `https://museum.yourdomain.com/staff`
- `https://museum.yourdomain.com/staff/**` (if supported)
- local `http://localhost:8081/staff` for dev

## 7. Smoke checklist

- [ ] `https://museum…/agent-manifest.json` loads
- [ ] `https://cafes…/agent-manifest.json` loads
- [ ] `https://plan…/` shows planner; status becomes real LLM via funded gateway (no BYOK)
- [ ] Consent cards show museum + café HTTPS origins
- [ ] `https://museum…/staff/` signs in with Supabase
- [ ] Browser network: `Authorization: Bearer` only on `/api/v1/inference/…` (same-origin rewrite → Cloud Run), never on peer venue origins
