# Cloud Run — simple first deploy (no domain yet)

Goal: get the API healthy on a `*.run.app` URL. Vercel domains come later.

## 0. GitHub

Repo: https://github.com/Codingbysid/access-relay  
Must have on `main`:

- `Dockerfile` (repo root)
- `cloudbuild.yaml` (optional; or set trigger to **Dockerfile**)

## 1. Secret Manager (create these 7 secrets)

| Secret name | Paste |
| --- | --- |
| `DATABASE_URL` | Postgres URL |
| `SUPABASE_URL` | `https://….supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | publishable/anon key |
| `SUPABASE_SECRET_KEY` | service-role key |
| `SUPABASE_JWT_ISSUER` | `https://….supabase.co/auth/v1` |
| `LLM_ROUTER_API_KEY` | Gemini key |
| `SESSION_SIGNING_SECRET` | 64-char hex from your local `.env` |

## 2. Create a **new** Cloud Run service

1. **Cloud Run → Create service**
2. **Continuously deploy from a repository** → connect `Codingbysid/access-relay` → branch `main`
3. Build type: **Dockerfile**  
   - Dockerfile path: `/Dockerfile`  
   - Context: `/`  
   (If the UI forces YAML, point it at `/cloudbuild.yaml`.)
4. Service name: `accessrelay-api`
5. Region: e.g. `us-central1`
6. Auth: **Allow unauthenticated**
7. Container port: **8080**
8. Leave container command empty

## 3. Variables (plain) — paste these exactly for first boot

```text
NODE_ENV=production
HOST=0.0.0.0
PORT=8080
ALLOW_TEST_AUTH=false
AI_ENABLED=true
PUBLIC_ORIGINS_BOOTSTRAP=true
LLM_ROUTER_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
LLM_ALLOWED_MODELS=gemini-2.5-flash
AI_GLOBAL_DAILY_TOKEN_LIMIT=250000
INFERENCE_MAX_RUNS_PER_SESSION=40
INFERENCE_MAX_CONCURRENT_PER_SESSION=4
INFERENCE_MAX_OUTPUT_TOKENS=2048
INFERENCE_DEFAULT_RESERVE_TOKENS=4000
SUPABASE_JWT_AUDIENCE=authenticated
```

`PUBLIC_ORIGINS_BOOTSTRAP=true` means you do **not** need plan/museum/cafes URLs yet. The API uses a temporary HTTPS placeholder until Vercel exists.

## 4. Secrets (reference Secret Manager → env)

| Env var | Secret |
| --- | --- |
| `DATABASE_URL` | `DATABASE_URL` |
| `SUPABASE_URL` | `SUPABASE_URL` |
| `SUPABASE_PUBLISHABLE_KEY` | `SUPABASE_PUBLISHABLE_KEY` |
| `SUPABASE_SECRET_KEY` | `SUPABASE_SECRET_KEY` |
| `SUPABASE_JWT_ISSUER` | `SUPABASE_JWT_ISSUER` |
| `LLM_ROUTER_API_KEY` | `LLM_ROUTER_API_KEY` |
| `SESSION_SIGNING_SECRET` | `SESSION_SIGNING_SECRET` |

## 5. Deploy → wait for green build

Open **Cloud Build → History**. When the build succeeds, open the service URL:

```text
https://YOUR-SERVICE-xxxxx.run.app/api/v1/health/live
```

Expect `{"status":"ok"}`.

Ready check (needs DB):

```text
https://YOUR-SERVICE-xxxxx.run.app/api/v1/health/ready
```

## 6. After Vercel (later)

Turn off bootstrap and set real frontend origins:

```text
PUBLIC_ORIGINS_BOOTSTRAP=false
PUBLIC_COORDINATOR_ORIGIN=https://….vercel.app
PUBLIC_MUSEUM_ORIGIN=https://….vercel.app
PUBLIC_CAFES_ORIGIN=https://….vercel.app
```

Then rebuild frontends with those same URLs (`pnpm agents:build`).
