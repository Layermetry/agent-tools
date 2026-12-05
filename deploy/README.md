# Deploying the hosted MCP server

This folder puts the Layermetry MCP server on the internet at
`https://mcp.layermetry.com/mcp`. It is its own Cloud Run service, called
`layermetry-mcp`, in project `kloudleads-editorai`, region `europe-west1`. It is
separate from the website (`layermetry-web`). A deploy here never changes the website,
and a website deploy never changes this server.

Nothing here has been run yet. The steps below are for the owner.

| File | What it does |
| --- | --- |
| `Dockerfile` | Builds the image: Node 22, production packages only, runs as the unprivileged `node` user. It downloads the published SDK type files from npm while it builds, so they live only inside the image. |
| `cloudbuild.yaml` | Tells Cloud Build to build that Dockerfile from the repository root. |
| `deploy-cloud-run.sh` | Creates the service account if needed, builds the image, and deploys it. |

## What the server needs

- **No secrets.** It reads only public pages: `https://layermetry.com/docs` and, at
  build time, the npm registry.
- **No login for users.** Anyone can connect, the way anyone can read the docs.
- **Its own service account with no roles** (`layermetry-mcp@kloudleads-editorai.iam.gserviceaccount.com`).
  The script creates it. The project's default compute account often has the
  project-wide Editor role, which a public server must not carry.

## First deploy

Run everything from the repository root, signed in with `gcloud auth login`.

### 1. Build and deploy

```bash
bash deploy/deploy-cloud-run.sh
```

The script:

1. stops if `packages/` or `deploy/` have uncommitted changes, because the image is
   tagged with the commit;
2. creates the service account if it does not exist;
3. builds the image in Cloud Build and stores it as
   `europe-west1-docker.pkg.dev/kloudleads-editorai/app-containers/layermetry-mcp:<commit>`;
4. deploys it with these settings:

| Setting | Value | Why |
| --- | --- | --- |
| `--min-instances` | 0 | No container runs, and nothing is billed, while nobody uses it. The first request after a quiet spell waits about 1 to 3 seconds for a container to start. `--cpu-boost` shortens that. |
| `--max-instances` | 3 | A ceiling on cost, and on how much load this service can put on the docs site. |
| `--concurrency` | 40 | Requests one container serves at once. Three containers serve 120 at once. |
| `--timeout` | 60 s | Every tool answers in a few seconds. Codex also gives up on a tool after 60 seconds. |
| `--memory` | 512 MiB | The search index over every docs page takes about 250 MB at its peak. |
| `--allow-unauthenticated` | | The endpoint is public, like the docs. |

To try a new version before it takes traffic:

```bash
NO_TRAFFIC=1 bash deploy/deploy-cloud-run.sh
```

It is then reachable only at `https://candidate---layermetry-mcp-<project number>.europe-west1.run.app/mcp`.
To give it all traffic afterwards:
`gcloud run services update-traffic layermetry-mcp --region europe-west1 --to-latest`.

### 2. Check it at its run.app address

The script prints the address. It looks like
`https://layermetry-mcp-<project number>.europe-west1.run.app`. The server accepts this
host name as well as `mcp.layermetry.com`, so it can be checked before DNS exists.

```bash
URL=https://layermetry-mcp-<project number>.europe-west1.run.app

curl -s $URL/health
# {"status":"ok"}

# A legacy client's greeting (revision 2025-11-25):
curl -s -X POST $URL/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'
# event: message
# data: {"result":{"protocolVersion":"2025-11-25",...,"serverInfo":{"name":"layermetry",...

# A modern client's first request (revision 2026-07-28):
curl -s -X POST $URL/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -H 'mcp-protocol-version: 2026-07-28' -H 'mcp-method: server/discover' \
  -d '{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientInfo":{"name":"curl","version":"1"},"io.modelcontextprotocol/clientCapabilities":{}}}}'
# {"result":{"supportedVersions":["2026-07-28"],...

claude mcp add --transport http layermetry-test $URL/mcp
claude mcp list      # layermetry-test: ... ✔ Connected
claude mcp remove layermetry-test
```

Use `/health` from outside, not `/healthz`. Both exist in the server, but Google's front
end may answer some paths that end in "z" itself, so `/healthz` is meant for checks from
inside Google Cloud.

### 3. Map mcp.layermetry.com to the service

This uses a Cloud Run domain mapping. It needs no load balancer and does not touch the
website's load balancer at `34.160.34.164`.

First check that your Google account has verified `layermetry.com`:

```bash
gcloud domains list-user-verified
```

If `layermetry.com` is not listed, run `gcloud domains verify layermetry.com` and follow
the Search Console steps (it adds a TXT record once).

Then create the mapping:

```bash
gcloud beta run domain-mappings create \
  --service layermetry-mcp \
  --domain mcp.layermetry.com \
  --region europe-west1 \
  --project kloudleads-editorai
```

### 4. Add the DNS record

At the DNS provider for `layermetry.com`, add exactly one record:

| Type | Name | Value | TTL |
| --- | --- | --- | --- |
| `CNAME` | `mcp` | `ghs.googlehosted.com.` | 3600 (or the provider's default) |

The name is `mcp` (some providers want the full name, `mcp.layermetry.com`). Do not
change any other record. `layermetry.com` and `www` stay on the website's load balancer.

The command in step 3 also prints the record it expects. If it prints something
different from the table, use what it prints.

### 5. Wait for the certificate, then check

Google issues the HTTPS certificate after it sees the DNS record. This usually takes 15
to 60 minutes, sometimes up to a day. Watch it with:

```bash
gcloud beta run domain-mappings describe --domain mcp.layermetry.com \
  --region europe-west1 --project kloudleads-editorai
# wait until the conditions say Ready: True and CertificateProvisioned: True
```

Then repeat the checks from step 2 with `URL=https://mcp.layermetry.com`, and connect a
real assistant:

```bash
claude mcp add --transport http layermetry https://mcp.layermetry.com/mcp
claude mcp list            # layermetry: https://mcp.layermetry.com/mcp (HTTP) - ✔ Connected
```

Also check these once:

- **Rate limit.** Send 70 quick requests from one computer. Requests after the 60th
  should get HTTP 429 with a `Retry-After` header:
  `for i in $(seq 70); do curl -s -o /dev/null -w '%{http_code}\n' -X POST https://mcp.layermetry.com/mcp -H 'content-type: application/json' -d '{}'; done | sort | uniq -c`.
  If every request gets 429 at once, or none ever does, the client address is not read
  correctly (see "Risks" below).
- **Wrong host.** `curl -s -o /dev/null -w '%{http_code}\n' -H 'host: evil.example' https://layermetry-mcp-<number>.europe-west1.run.app/mcp -X POST -d '{}'`
  should print `403` or `404`.
- **Logs.** In Cloud Logging, the service's own lines look like
  `{"severity":"INFO","message":"mcp request","method":"tools/call","tool":"get_setup_guide","era":"modern","status":200,"outcome":"ok","durationMs":412}`.
  They never contain request bodies, tool arguments or IP addresses.

## Cloud Run's own request log holds IP addresses

The server itself never logs an IP address. But Cloud Run writes its own log line for
every request (log name `run.googleapis.com/requests`), and that line includes the
caller's IP address and user agent. To keep no IP addresses at all, exclude those lines
for this service. This changes a Google Cloud setting, so it is your decision:

```bash
gcloud logging sinks update _Default --project kloudleads-editorai \
  --add-exclusion='name=layermetry-mcp-requests,description=No per-request lines with IP addresses for the public MCP server,filter=resource.type="cloud_run_revision" AND resource.labels.service_name="layermetry-mcp" AND log_id("run.googleapis.com/requests")'
```

Without these lines you lose Cloud Run's per-request latency view for this service.
The server's own lines (method, tool, status, duration) remain.

## Settings the container reads

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | Set by Cloud Run. |
| `ALLOWED_HOSTS` | `mcp.layermetry.com` | Host names to answer for, comma-separated. The localhost names are always allowed, for development. |
| `RATE_LIMIT_PER_MINUTE` | `120` | Average requests per minute per client address. |
| `RATE_LIMIT_BURST` | `60` | Requests a client may send at once after a quiet spell. |
| `TRUST_FORWARDED_FOR` | `1` in the image | Take the client address from the last `X-Forwarded-For` entry. |
| `LAYERMETRY_DOCS_BASE_URL` | `https://layermetry.com/docs` | Where the docs are read from. Only for testing against a staging copy of the docs site. |
| `LAYERMETRY_TYPES_FILE` | `/app/generated/sdk-types.json` in the image | The SDK type files written at build time. |

## Later deploys

After an SDK release or a server change, run `bash deploy/deploy-cloud-run.sh` again.
The docs need no deploy: the server reads them live, with a 15-minute cache.

## Risks and limits

- **The rate limit is per container.** With up to 3 containers, one client can get up
  to 3 times the limit. A shared limit needs a shared store (for example Redis) or a
  load balancer with Cloud Armor in front of the service.
- **The client address.** On Cloud Run the server uses the last `X-Forwarded-For` entry,
  which Google's front end adds and a client cannot set. Google does not document this
  format for domain mappings in a way I could confirm, so check it once with the
  rate-limit test above.
- **Domain mappings are a preview feature of Cloud Run.** If Google retires them, put
  the service behind the website's load balancer instead: a serverless network endpoint
  group for `layermetry-mcp`, a host rule for `mcp.layermetry.com`, the certificate
  extended to that name, and an `A` record `mcp` → `34.160.34.164` in place of the CNAME.
  That also allows Cloud Armor rules, but it changes the website's load balancer.
