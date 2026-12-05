#!/usr/bin/env bash
# Builds the hosted MCP server and deploys it to Cloud Run as the service
# "layermetry-mcp". It is a separate service from the website (layermetry-web), so a
# deploy here never touches the website.
#
#   bash deploy/deploy-cloud-run.sh            # build and deploy; the new revision takes all traffic
#   NO_TRAFFIC=1 bash deploy/deploy-cloud-run.sh   # deploy with no traffic, at the test address "candidate---…"
#   TAG=abc123 bash deploy/deploy-cloud-run.sh     # deploy an image that is already built
#
# Run it from the repository root, signed in with `gcloud auth login`.
# See deploy/README.md for the first-time steps (service account, domain, DNS).
set -euo pipefail

PROJECT=kloudleads-editorai
REGION=europe-west1
SERVICE=layermetry-mcp
REPOSITORY=app-containers
# A service account of its own, with no roles. The server reads only public web pages,
# so it needs no access to anything in the project. (The default compute account often
# has the project-wide Editor role, which this server must not carry.)
SA="${SERVICE}@${PROJECT}.iam.gserviceaccount.com"

cd "$(dirname "$0")/.."
TAG="${TAG:-$(git rev-parse --short HEAD)}"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT}/${REPOSITORY}/${SERVICE}:${TAG}"

if ! git diff --quiet HEAD -- packages deploy; then
  echo "Uncommitted changes in packages/ or deploy/. Commit them first, so the image tag names the code it holds." >&2
  exit 1
fi

if ! gcloud iam service-accounts describe "$SA" --project "$PROJECT" >/dev/null 2>&1; then
  echo "Creating service account ${SA} (no roles)"
  gcloud iam service-accounts create "$SERVICE" --project "$PROJECT" \
    --display-name "Layermetry MCP server (reads public docs only)"
fi

if [ -z "${SKIP_BUILD:-}" ] && ! gcloud artifacts docker images describe "$IMAGE" --project "$PROJECT" >/dev/null 2>&1; then
  echo "Building ${IMAGE} in Cloud Build"
  gcloud builds submit . --project "$PROJECT" --config deploy/cloudbuild.yaml --substitutions "_IMAGE=${IMAGE}"
fi

# The host names the server answers for. A request addressed to any other name is
# refused (DNS rebinding protection). The second name is the service's own run.app
# address, so the service can be tested before the DNS record exists.
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"
RUN_APP_HOST="${SERVICE}-${PROJECT_NUMBER}.${REGION}.run.app"
ALLOWED_HOSTS="mcp.layermetry.com,${RUN_APP_HOST}"

TRAFFIC_FLAGS=""
if [ -n "${NO_TRAFFIC:-}" ]; then
  TRAFFIC_FLAGS="--no-traffic --tag candidate"
  # The tagged test address is candidate---<service>-<number>.<region>.run.app.
  ALLOWED_HOSTS="${ALLOWED_HOSTS},candidate---${RUN_APP_HOST}"
fi

echo "Deploying ${IMAGE}${NO_TRAFFIC:+ with no traffic (tag: candidate)}"

# Why these numbers:
# - min-instances 0: no container runs (and nothing is billed) while nobody uses it. The
#   first request after a quiet spell waits for a container to start, about 1 to 3
#   seconds; --cpu-boost shortens that.
# - max-instances 3: a ceiling on cost and on the load this service can put on the docs
#   site. Each container serves up to 40 requests at once (--concurrency), so 3 serve 120.
# - timeout 60 s: every tool answers in a few seconds (the docs site timeout is 4 s, the
#   full-text download 20 s). Codex also gives up on a tool after 60 s.
# - 512 MiB: the search index over every docs page takes about 250 MB at its peak.
# shellcheck disable=SC2086
gcloud run deploy "$SERVICE" \
  --project "$PROJECT" \
  --region "$REGION" \
  --image "$IMAGE" \
  --allow-unauthenticated \
  --port 8080 \
  --cpu 1 \
  --memory 512Mi \
  --min-instances 0 \
  --max-instances 3 \
  --concurrency 40 \
  --timeout 60 \
  --cpu-boost \
  --service-account "$SA" \
  `# ALLOWED_HOSTS holds commas, so the list uses "@" between variables (gcloud topic escaping).` \
  --set-env-vars "^@^ALLOWED_HOSTS=${ALLOWED_HOSTS}@RATE_LIMIT_PER_MINUTE=120@RATE_LIMIT_BURST=60" \
  $TRAFFIC_FLAGS

URL="https://${RUN_APP_HOST}"
[ -n "${NO_TRAFFIC:-}" ] && URL="https://candidate---${RUN_APP_HOST}"
echo
echo "Deployed. Quick checks (see deploy/README.md for the full list):"
echo "  curl -s ${URL}/health"
echo "  curl -s -X POST ${URL}/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \\"
echo "    -d '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-11-25\",\"capabilities\":{},\"clientInfo\":{\"name\":\"curl\",\"version\":\"1\"}}}'"
