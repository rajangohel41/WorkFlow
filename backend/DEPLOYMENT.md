# WorkFlow Backend — Production Deployment Blueprint

This guide documents how to run the WorkFlow backend reliably in production with **strict MongoDB Atlas `/32` IP allowlisting**, **persistent Socket.IO WebSockets**, **Upstash Redis**, and **private Vercel Blob storage**.

> **Security Rule:** Never add `0.0.0.0/0` to MongoDB Atlas unless you explicitly accept public exposure. Never commit credentials, tokens, or connection strings to Git.

---

## Current Architecture Note (Vercel Hobby)

- **Vercel Hobby** does **not** support outbound **Static IPs** (required for strict `/32` Atlas allowlisting).
- **Vercel Serverless Functions** do **not** run a persistent WebSocket server for Socket.IO.
- `backend/api/index.js` skips `initSocketServer()` automatically when `VERCEL=1` (unless `ENABLE_SERVERLESS_SOCKETS=true`) to avoid dead Redis reconnect loops on HTTP cold starts and `/health`.
- The full API + Socket.IO server entrypoint is **`backend/src/index.js`**.

---

## Recommended Path: Stateful Node Host (Option C)

Deploying `backend/src/index.js` on a stateful host near **Mumbai (`ap-south-1`)** solves both blockers at once:
1. Matches MongoDB Atlas `Cluster0` region (`AP_SOUTH_1`), minimizing query latency.
2. Provides fixed outbound IP(s) for strict `/32` Atlas allowlisting.
3. Hosts persistent Socket.IO WebSocket connections with Redis pub/sub scaling and graceful `SIGTERM` shutdown.

> **Strictly ₹0/month?** See [`ORACLE_FREE_DEPLOY.md`](./ORACLE_FREE_DEPLOY.md) and the ready-to-run Docker Compose + Caddy kit under `backend/deploy/oracle/` (no Redis required on a single VM!).

### Hosting Comparison (Verified Fixed Outbound IP + Socket.IO)

| Platform | Region | Fixed Outbound IP | WebSockets / Socket.IO | Est. Monthly Cost | Notes |
|---|---|---|---|---|---|
| **Oracle Cloud Always Free** *(₹0/mo option)* | **Mumbai (`ap-mumbai-1`)** | 1 reserved public IP (tier limit) | Yes (VM) | **₹0/mo** | `A1.Flex` (2 OCPU / 12 GB ARM) or `E2.1.Micro` (1 GB AMD); watch capacity & 7-day idle reclamation |
| **AWS Lightsail** *(Best paid Mumbai match)* | **Mumbai (`ap-south-1`)** | **Included free** while attached | Yes (persistent Node/Docker) | **$5/mo** (512 MB, 500 GB) or **$7/mo** (1 GB, 1 TB) | Exact same region as Atlas `Cluster0` (`AP_SOUTH_1`); India accounts billed in INR + GST |
| **DigitalOcean Basic Droplet** *(Best paid value)* | **Bangalore (`BLR1`)** | **Included free** (Reserved IPv4 while attached) | Yes (persistent Node/Docker) | **$4/mo** (512 MB, 500 GiB) or **$6/mo** (1 GB, 1 TiB) | Very low latency to Mumbai Atlas; simple flat billing |
| **Railway Pro** | Singapore (no Mumbai) | Included in Pro (HA IP group) | Yes (always-on w/ static IP) | **$20/mo** base (usage credit) | Static IPs **not** available on $5 Hobby plan |
| **Fly.io** | Mumbai (`bom`) | Dedicated egress IP (~$3.60/mo) | Yes (persistent micro-VM) | **~$6–$10/mo** | Requires Fly.io account |
| **Render** | Singapore (no Mumbai) | Dedicated IP set ($100/mo + $25 Pro) | Yes (Starter $7/mo) | **$132/mo** min | Free tier sleeps & uses shared rotating CIDRs |
| **Vercel Pro + Static IPs** | `iad1`/`bom1` | Add-on ($100/mo/project + $20 Pro) | **No** (Serverless) | **~$120/mo** min | Still cannot host persistent Socket.IO |

### Service Settings
- **Root Directory:** `backend`
- **Install Command:** `npm ci --omit=dev`
- **Start Command:** `node src/index.js`
- **Health Check Path:** `/health` (returns `200 {"ok":true,"status":"healthy"}` without requiring DB)
- **Node Version:** `24.x` (or `22.x` LTS)

### Required Environment Variables (Set in Host Dashboard Only)

| Variable | Purpose |
|---|---|
| `NODE_ENV` | `production` |
| `PORT` | Assigned by host (defaults to `5000`) |
| `MONGODB_URI` | Atlas SRV connection string using least-privilege `workflow-production` user (`readWrite` on `workflow`) |
| `JWT_ACCESS_SECRET` | Random secret, ≥ 32 chars (must differ from refresh secret) |
| `JWT_REFRESH_SECRET` | Random secret, ≥ 32 chars (must differ from access secret) |
| `CLIENT_ORIGIN` | `https://workflow-project-mu.vercel.app` |
| `APP_URL` | `https://workflow-project-mu.vercel.app` |
| `REDIS_URL` | Working Upstash Redis TLS URL (`rediss://...`, replacing deprovisioned `settled-condor-108987.upstash.io`) |
| `BLOB_READ_WRITE_TOKEN` | Token from existing private Vercel Blob store `workflow-attachments` (`store_GI2HKY1hKUPbScBf`, `iad1`) |
| `GOOGLE_CLIENT_ID` | Google OAuth Web Client ID (if Google Sign-In is enabled) |
| `RESEND_API_KEY` | Resend API key (if password recovery emails are enabled) |
| `EMAIL_FROM` | Verified sender email address for Resend |
| `ENABLE_PASSWORD_RECOVERY` | `true` or `false` (`false` explicitly disables recovery endpoints even if key is set) |

### Step-by-Step Cutover Checklist
1. **Provision Upstash Redis:** Create a new Redis database (prefer region closest to `ap-south-1` / Mumbai) and set `REDIS_URL`.
2. **Deploy `backend/src/index.js`:** Configure all env vars above and confirm `/health` returns `200`.
3. **Allowlist Egress IP in Atlas:** Add only the host's assigned static outbound IP(s) as `/32` entries in **Atlas → Project `streamify` → Security → Network Access** (keep `workflow-production` least-privilege user unchanged).
4. **Verify DB Connectivity:** Confirm `GET https://<backend-host>/api/v1/auth/me` returns `401` (not `500`), confirming MongoDB is connected.
5. **Update Frontend Proxy & Socket URL:**
   - Update `frontend/vercel.json` rewrites for `/api/v1/:path*` and `/uploads/:path*` to point to `https://<backend-host>`.
   - Set `VITE_SOCKET_URL=https://<backend-host>` on Vercel `workflow-project` and redeploy.
6. **Verify Vercel `workflow-project` Branch Tracking:** Confirm Production Branch is set to `master` so merges auto-promote `workflow-project-mu.vercel.app`.

---

## Alternative Path: Vercel Pro + Static IPs (Option B)

- Upgrade Vercel team from **Hobby** to **Pro** (`$20/seat/mo`).
- Enable the **Static IPs** add-on on `workflow-backend` (`$100/mo/project` + regional data transfer).
- Optionally set Function Region to `bom1` to match Atlas `AP_SOUTH_1`.
- Add the assigned static IP(s) as `/32` entries in Atlas **Security → Network Access**.
- Provision a working Upstash Redis database and update `REDIS_URL` (note: persistent Socket.IO WebSockets still require a stateful host or a managed realtime service).

---

## Post-Cutover E2E Verification Checklist
- [ ] `GET /health` and `GET /api/v1/health` return `200`.
- [ ] `GET /api/v1/auth/me` (unauthenticated) returns `401` (not `500`).
- [ ] Disallowed `Origin` returns `403`.
- [ ] Register → Login → Org switch → Project → Task → Comment → Logout flow passes with isolated test accounts.
- [ ] Private Blob `upload-intent` → direct upload → `complete` → authorized download (`200`, `nosniff`, `private`) → cross-tenant deny (`403`) → delete passes.
- [ ] Multi-user cross-tenant isolation passes across two organizations.
- [ ] Live Socket.IO real-time updates propagate within same org and never leak across orgs.
- [ ] Desktop, tablet, and mobile browser checks show zero console/network errors.
