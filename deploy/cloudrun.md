# Cloud Run (API)

Deploy the Fastify API (`apps/api`) to Google Cloud Run. Frontends on Vercel rewrite `/api/*` to this service.

## 0. Prerequisites

```bash
gcloud auth login
gcloud config set project YOUR_GCP_PROJECT_ID
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com

# One-time Artifact Registry repo
gcloud artifacts repositories create accessrelay \
  --repository-format=docker \
  --location=YOUR_REGION \
  --description="AccessRelay images"
```

Pick real values (examples only):

| Token | Example |
| --- | --- |
| `YOUR_GCP_PROJECT_ID` | `accessrelay-prod` |
| `YOUR_REGION` | `us-central1` |
| `PUBLIC_COORDINATOR_ORIGIN` | `https://plan.yourdomain.com` |
| `PUBLIC_MUSEUM_ORIGIN` | `https://museum.yourdomain.com` |
| `PUBLIC_CAFES_ORIGIN` | `https://cafes.yourdomain.com` |

Production startup **refuses** `ALLOW_TEST_AUTH`, localhost / `.example` origins, and missing funded-inference secrets.

## 1. Secrets (Secret Manager)

```bash
# Create once (paste real values when prompted / via --data-file)
echo -n 'postgresql://…' | gcloud secrets create DATABASE_URL --data-file=-
echo -n 'https://YOUR_PROJECT.supabase.co' | gcloud secrets create SUPABASE_URL --data-file=-
echo -n 'YOUR_SUPABASE_PUBLISHABLE_KEY' | gcloud secrets create SUPABASE_PUBLISHABLE_KEY --data-file=-
echo -n 'YOUR_SUPABASE_SECRET_KEY' | gcloud secrets create SUPABASE_SECRET_KEY --data-file=-
echo -n 'https://YOUR_PROJECT.supabase.co/auth/v1' | gcloud secrets create SUPABASE_JWT_ISSUER --data-file=-
echo -n 'YOUR_GEMINI_OR_ROUTER_API_KEY' | gcloud secrets create LLM_ROUTER_API_KEY --data-file=-
openssl rand -hex 32 | gcloud secrets create SESSION_SIGNING_SECRET --data-file=-

# Grant the Cloud Run runtime SA access (adjust SA if you use a custom one)
PROJECT_NUMBER=$(gcloud projects describe YOUR_GCP_PROJECT_ID --format='value(projectNumber)')
RUNTIME_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
for S in DATABASE_URL SUPABASE_URL SUPABASE_PUBLISHABLE_KEY SUPABASE_SECRET_KEY SUPABASE_JWT_ISSUER LLM_ROUTER_API_KEY SESSION_SIGNING_SECRET; do
  gcloud secrets add-iam-policy-binding "$S" \
    --member="serviceAccount:${RUNTIME_SA}" \
    --role="roles/secretmanager.secretAccessor"
done
```

## 2. Build & deploy

```bash
export PROJECT=YOUR_GCP_PROJECT_ID
export REGION=YOUR_REGION
export IMAGE="${REGION}-docker.pkg.dev/${PROJECT}/accessrelay/api:latest"

# From repo root
gcloud builds submit --tag "$IMAGE" -f apps/api/Dockerfile .

gcloud run deploy accessrelay-api \
  --image "$IMAGE" \
  --region "$REGION" \
  --platform managed \
  --allow-unauthenticated \
  --port 8080 \
  --cpu 1 \
  --memory 512Mi \
  --min-instances 0 \
  --max-instances 10 \
  --set-secrets DATABASE_URL=DATABASE_URL:latest,SUPABASE_URL=SUPABASE_URL:latest,SUPABASE_PUBLISHABLE_KEY=SUPABASE_PUBLISHABLE_KEY:latest,SUPABASE_SECRET_KEY=SUPABASE_SECRET_KEY:latest,SUPABASE_JWT_ISSUER=SUPABASE_JWT_ISSUER:latest,LLM_ROUTER_API_KEY=LLM_ROUTER_API_KEY:latest,SESSION_SIGNING_SECRET=SESSION_SIGNING_SECRET:latest \
  --set-env-vars "^|^NODE_ENV=production|HOST=0.0.0.0|PORT=8080|ALLOW_TEST_AUTH=false|AI_ENABLED=true|PUBLIC_COORDINATOR_ORIGIN=https://plan.yourdomain.com|PUBLIC_MUSEUM_ORIGIN=https://museum.yourdomain.com|PUBLIC_CAFES_ORIGIN=https://cafes.yourdomain.com|LLM_ROUTER_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai|LLM_ALLOWED_MODELS=gemini-2.5-flash|AI_GLOBAL_DAILY_TOKEN_LIMIT=250000|INFERENCE_MAX_RUNS_PER_SESSION=40|INFERENCE_MAX_CONCURRENT_PER_SESSION=4|INFERENCE_MAX_OUTPUT_TOKENS=2048|INFERENCE_DEFAULT_RESERVE_TOKENS=4000|INFERENCE_MAX_CALLS_PER_RUN=12|INFERENCE_MAX_TOKENS_PER_RUN=12000|INFERENCE_MAX_REQUEST_BYTES=65536|DEMO_SESSION_RATE_LIMIT_MAX=20|DEMO_SESSION_RATE_LIMIT_WINDOW_MS=60000|SUPABASE_JWT_AUDIENCE=authenticated"
```

Capture the service URL:

```bash
export PUBLIC_API_BASE_URL="$(gcloud run services describe accessrelay-api --region "$REGION" --format='value(status.url)')"
echo "$PUBLIC_API_BASE_URL"
# → https://accessrelay-api-xxxxx-uc.a.run.app
```

## 3. All Cloud Run env vars (single paste block)

Use **either** `--set-env-vars` for non-secrets **or** the Cloud Console → service → Edit & deploy → Variables & secrets.

### Non-secret env vars (set in one go)

```text
NODE_ENV=production
HOST=0.0.0.0
PORT=8080
ALLOW_TEST_AUTH=false
AI_ENABLED=true
PUBLIC_COORDINATOR_ORIGIN=https://plan.yourdomain.com
PUBLIC_MUSEUM_ORIGIN=https://museum.yourdomain.com
PUBLIC_CAFES_ORIGIN=https://cafes.yourdomain.com
LLM_ROUTER_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
LLM_ALLOWED_MODELS=gemini-2.5-flash
AI_GLOBAL_DAILY_TOKEN_LIMIT=250000
INFERENCE_MAX_RUNS_PER_SESSION=40
INFERENCE_MAX_CONCURRENT_PER_SESSION=4
INFERENCE_MAX_OUTPUT_TOKENS=2048
INFERENCE_DEFAULT_RESERVE_TOKENS=4000
INFERENCE_MAX_CALLS_PER_RUN=12
INFERENCE_MAX_TOKENS_PER_RUN=12000
INFERENCE_MAX_REQUEST_BYTES=65536
DEMO_SESSION_RATE_LIMIT_MAX=20
DEMO_SESSION_RATE_LIMIT_WINDOW_MS=60000
SUPABASE_JWT_AUDIENCE=authenticated
```

### Secrets (mount as secrets, not plain env)

| Secret name | Maps to env | Notes |
| --- | --- | --- |
| `DATABASE_URL` | `DATABASE_URL` | Postgres (Supabase pooler or Cloud SQL) |
| `SUPABASE_URL` | `SUPABASE_URL` | `https://….supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | `SUPABASE_PUBLISHABLE_KEY` | Public/anon key |
| `SUPABASE_SECRET_KEY` | `SUPABASE_SECRET_KEY` | Service-role — API only |
| `SUPABASE_JWT_ISSUER` | `SUPABASE_JWT_ISSUER` | Usually `https://….supabase.co/auth/v1` |
| `LLM_ROUTER_API_KEY` | `LLM_ROUTER_API_KEY` | Gemini / OpenAI-compatible key |
| `SESSION_SIGNING_SECRET` | `SESSION_SIGNING_SECRET` | ≥32 random chars |

### Optional if you prefer plain env instead of secrets (dev only)

Do **not** do this for production keys. Prefer Secret Manager.

## 4. Database migrate / seed

Run against the production DB from a trusted machine (VPN / Cloud Shell):

```bash
export DATABASE_URL='postgresql://…'   # production
pnpm --filter @accessrelay/api db:migrate
# Demo data only if intentional:
# SEED_ALLOW_REMOTE=true SEED_ALLOW_OVERWRITE=true pnpm db:seed:demo
```

## 5. Smoke check

```bash
curl -sS "$PUBLIC_API_BASE_URL/api/v1/venues/museum-demo/snapshot" | head
# Funded session mint is origin-locked to PUBLIC_COORDINATOR_ORIGIN (browser Origin header).
```

Then continue with [vercel.md](./vercel.md): set `PUBLIC_API_BASE_URL`, run `pnpm hosting:prepare`, rebuild agents with HTTPS partner origins, deploy frontends.
