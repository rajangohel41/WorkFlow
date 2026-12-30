# WorkFlow — Strictly ₹0/month Production Deployment Guide (Oracle Cloud Always Free + Vercel Free)

This setup runs WorkFlow permanently at **₹0/month** with:
- **Frontend:** Existing Vercel Hobby free plan (`https://workflow-project-mu.vercel.app`).
- **Backend + Persistent Socket.IO:** Single **Oracle Cloud Always Free** VM in **Mumbai (`ap-mumbai-1`)** (co-located with MongoDB Atlas `Cluster0` in `AP_SOUTH_1`).
- **Database:** Existing MongoDB Atlas M0 free tier (`workflow` DB) locked to the VM's **single `/32` Reserved Public IP** (**no `0.0.0.0/0`**).
- **File Storage:** Existing private Vercel Blob store `workflow-attachments` (`store_GI2HKY1hKUPbScBf`).
- **Redis:** **Not required** on a single-VM backend! Leave `REDIS_URL` unset and set `ALLOW_IN_MEMORY_SOCKETS_IN_PROD=true` so all Socket.IO clients share the single Node.js process cleanly with zero Redis errors or external dependency.
- **HTTPS / WSS Certificate:** Free automatic Let's Encrypt certificate via Caddy using a free hostname (`<ip-with-dashes>.sslip.io` or DuckDNS).

---

## Verified Always Free Limits & ARM Compatibility

| Item | Current Always Free Allowance | Notes |
|---|---|---|
| **ARM (`VM.Standard.A1.Flex`)** | **2 OCPUs, 12 GB RAM** total (1,500 OCPU-hr + 9,000 GB-hr/mo) | Recommended shape (e.g., 1 OCPU / 6 GB or 2 OCPU / 12 GB). *Often hits "Out of host capacity" in Mumbai — retry or use AMD fallback below.* |
| **AMD fallback (`VM.Standard.E2.1.Micro`)** | Up to **2 VMs**, 1/8 OCPU + **1 GB RAM** each | x86_64 — rarely out of capacity. Our `setup.sh` adds a 2 GB swapfile so Express + Socket.IO + Caddy run smoothly on 1 GB RAM. |
| **Storage & Bandwidth** | **200 GB** Block Volume, **10 TB/mo** outbound | More than enough for WorkFlow. |
| **Public IP (Static `/32`)** | Ephemeral persists across reboots; **Reserved Public IP** stays static across terminate/recreate | Assign a **Reserved Public IP** and allowlist **only** `<VM_IP>/32` in MongoDB Atlas! |
| **Home Region Rule** | Must match sign-up Home Region (`ap-mumbai-1`) | Select **India West (Mumbai)** at account creation. |
| **Idle Reclamation Caveat** | Always Free VMs with <20% CPU, network, AND memory (95th pct) for 7 consecutive days may be reclaimed | Free-tier accounts require identity/card verification (₹0 charged unless you upgrade). Upgrading to PAYG later while staying inside Always Free quotas avoids reclamation, though not required to start. |

### ARM64 Dependency Compatibility Check
- `backend/Dockerfile` uses **`node:24-bookworm-slim` (`glibc`)**, multi-arch for **both `linux/arm64` and `linux/amd64`**.
- All backend dependencies are pure JavaScript **except `argon2@^0.45.1`**. Switching from Alpine (`musl`) to Debian slim (`glibc`) ensures `argon2` uses standard prebuilt binaries cleanly on **both** `A1.Flex` (ARM64) and `E2.1.Micro` (AMD64) without `node-gyp` build failures.

---

## Exact Account-Owner Steps (Cannot Be Automated Without Your Oracle Account)

### Step 1 — Create Oracle Cloud Always Free Account & VM
1. Sign up at https://cloud.oracle.com and choose **Home Region: India West (Mumbai) — `ap-mumbai-1`**. *(Card verification is required by Oracle; Always Free tier stays ₹0/mo.)*
2. **Networking → Virtual Cloud Networks → Create VCN with Internet Connectivity.**
   - In the public subnet **Security List → Ingress Rules**, add:
     - TCP port `80` from `0.0.0.0/0` (HTTP → Let's Encrypt ACME / HTTPS redirect)
     - TCP port `443` from `0.0.0.0/0` (HTTPS + WSS)
3. **Compute → Instances → Create Instance:**
   - Image: **Ubuntu 24.04 Minimal** (or Standard)
   - Shape: **`VM.Standard.A1.Flex`** (1 OCPU, 6 GB RAM). If Mumbai reports *"Out of host capacity"*, switch shape to **`VM.Standard.E2.1.Micro`** (AMD, 1 GB RAM).
   - Add your SSH public key.
4. **Convert / Attach a Reserved Public IP:**
   - Instance page → **Attached VNICs → Primary VNIC → IPv4 Addresses → Edit** → select **Reserved public IP → Create new reserved public IP**.
   - Note that static IPv4 (example format: `129.154.xx.xx`).

### Step 2 — Allowlist ONLY This Single IP in MongoDB Atlas
- Go to **Atlas → Project `streamify` → Security → Network Access → Add IP Address**.
- Enter **`<YOUR_ORACLE_VM_IP>/32`** (comment: `Oracle Mumbai WorkFlow backend`).
- **Do NOT add `0.0.0.0/0`.** Existing `workflow-production` user stays untouched (`readWrite` on `workflow`).

### Step 3 — Deploy Backend + Caddy on the VM
SSH into the VM and run:
```bash
git clone -b master https://github.com/rajangohel41/WorkFlow.git
cd WorkFlow/backend/deploy/oracle
cp .env.production.example .env
nano .env   # Fill in MONGODB_URI, generated 64-char JWT secrets, BLOB_READ_WRITE_TOKEN, API_DOMAIN
chmod +x setup.sh
./setup.sh
```
- **Free domain tip (no purchase):** Set `API_DOMAIN` to `<ip-with-dashes>.sslip.io` (e.g., if IP is `129.154.10.20`, use `129-154-10-20.sslip.io`), or create a free subdomain on `duckdns.org`.
- **Generate JWT secrets on the VM:** run `openssl rand -hex 32` twice (separate values for access & refresh).

### Step 4 — Verify Backend Before Switching Frontend Traffic
```bash
curl https://<API_DOMAIN>/health    # Expect 200 {"ok":true,"status":"healthy"}
curl https://<API_DOMAIN>/ready     # Expect 200 {"ok":true,"status":"ready","db":"connected"}
curl -i https://<API_DOMAIN>/api/v1/auth/me  # Expect 401 (NOT 500/503)
```

### Step 5 — Cut Over Frontend (After Verification)
1. In `frontend/vercel.json`, update `/api/v1/:path*` and `/uploads/:path*` destinations from `https://workflow-backend-bay.vercel.app` to `https://<API_DOMAIN>`.
2. On Vercel `workflow-project`, set `VITE_SOCKET_URL=https://<API_DOMAIN>` and verify **Branch Tracking** is `master`.
3. Confirm Google Cloud Console **Authorized JavaScript origins** includes `https://workflow-project-mu.vercel.app`, and backend `.env` `GOOGLE_CLIENT_ID` matches `VITE_GOOGLE_CLIENT_ID`.
4. Run full live E2E test: Signup → Login → Logout → Refresh session → Google Login → Org switch → Blob upload/download → Socket.IO real-time update.

---

## Honest Assessment If Oracle Capacity Is Unavailable
No other major cloud provider currently offers a permanent **₹0/month** always-on Node.js + WebSocket backend **with a dedicated static outbound IPv4** for strict `/32` MongoDB Atlas allowlisting:
- **Render / Koyeb / Hugging Face Free:** Dynamic/shared IPs, sleep on idle, no guaranteed `/32` static IP.
- **Railway Hobby:** $5/mo (no static IP).
- **Vercel Hobby:** ₹0/mo, dynamic IPs (no static IP, no persistent WebSockets).

So within Oracle Cloud, trying **`VM.Standard.E2.1.Micro` (AMD)** immediately when `A1.Flex` (ARM) shows *"Out of host capacity"* is the most reliable ₹0/month path.
