# WorkFlow — Strictly ₹0/month Production Deployment Guide (Oracle Cloud Always Free + Vercel Free)

This setup runs WorkFlow permanently at **₹0/month** with:
- **Frontend:** Existing Vercel Hobby free plan (`https://workflow-project-mu.vercel.app`).
- **Backend + Persistent Socket.IO:** Single **Oracle Cloud Always Free** VM in **Mumbai (`ap-mumbai-1`)** (co-located with MongoDB Atlas `Cluster0` in `AP_SOUTH_1`).
- **Database:** Existing MongoDB Atlas M0 free tier (`workflow` DB) locked to the VM's **single `/32` Reserved Public IP** (**no `0.0.0.0/0`**).
- **File Storage:** Existing private Vercel Blob store `workflow-attachments` (`store_GI2HKY1hKUPbScBf`).
- **Redis:** **Not required** on a single-VM backend! Leave `REDIS_URL` unset and set `ALLOW_IN_MEMORY_SOCKETS_IN_PROD=true` so all Socket.IO clients share the single Node.js process cleanly.
- **HTTPS / WSS Certificate:** Free automatic Let's Encrypt certificate via Caddy using `<ip-with-dashes>.sslip.io` or DuckDNS.
- **First-party cookies + cross-origin WebSockets:** Keep Vercel's `/api/v1/:path*` rewrite so `HttpOnly; SameSite=Lax; Secure` cookies stay first-party on `workflow-project-mu.vercel.app`. `GET /api/v1/auth/me` returns a fresh in-memory `accessToken` so Socket.IO (`VITE_SOCKET_URL=https://<API_DOMAIN>`) authenticates cleanly even after a full browser refresh.

---

## Verified Always Free Limits & ARM Compatibility

| Item | Current Always Free Allowance | Notes |
|---|---|---|
| **ARM (`VM.Standard.A1.Flex`)** | **2 OCPUs, 12 GB RAM** total (1,500 OCPU-hr + 9,000 GB-hr/mo) | Recommended (choose 1 OCPU / 6 GB RAM). *May show "Out of host capacity" in Mumbai — use AMD fallback below.* |
| **AMD fallback (`VM.Standard.E2.1.Micro`)** | Up to **2 VMs**, 1/8 OCPU + **1 GB RAM** each | x86_64 — rarely out of capacity. `setup.sh` adds a 2 GB swapfile + `docker-compose.yml` caps memory (`512m` backend + `128m` Caddy). |
| **Storage & Bandwidth** | **200 GB** Block Volume, **10 TB/mo** outbound | More than enough for WorkFlow. |
| **Public IP (Static `/32`)** | **Reserved Public IP** stays static across reboot/recreate | Allowlist **only** `<VM_IP>/32` in MongoDB Atlas! |
| **Home Region Rule** | Must match sign-up Home Region (`ap-mumbai-1`) | Select **India West (Mumbai)** at account creation (cannot be changed later). |
| **Idle Reclamation Caveat** | Always Free VMs with `<20%` CPU, network, AND memory (95th pct) for 7 days may be reclaimed | Free-tier signup requires card verification (₹0 charged unless you upgrade). |

### Architecture Compatibility (`linux/arm64` & `linux/amd64`)
- `backend/Dockerfile` uses **`node:24-bookworm-slim` (`glibc`)**, multi-arch for both **`linux/arm64`** (`A1.Flex`) and **`linux/amd64`** (`E2.1.Micro`).
- Native addon **`argon2@^0.45.1`** (`backend/src/models/User.js`) loads prebuilt `glibc` binaries cleanly on both architectures.
- `docker-compose.yml` sets `security_opt: ["no-new-privileges:true"]`, JSON log rotation (`10m × 3`), memory caps (`512m`/`128m`), and `depends_on: backend: condition: service_healthy`.

---

## Exact Oracle Cloud Console Navigation (Step-by-Step)

### Step 1 — Sign Up (Home Region: Mumbai)
1. Open **https://cloud.oracle.com** → **Start for free**.
2. Enter email & verify → choose **Account type: Individual**.
3. **CRITICAL:** Set **Home Region** = **`India West (Mumbai)` (`ap-mumbai-1`)**. *(Cannot be changed later.)*
4. Complete identity/card verification (₹0/month Always Free — do not upgrade to PAYG).

### Step 2 — Create VCN & Open Ports 80 / 443
1. Open top-left **☰ Menu** → **Networking** → **Virtual Cloud Networks**.
2. Click **Start VCN Wizard** → select **Create VCN with Internet Connectivity** → **Start VCN Wizard**.
3. Name it `workflow-vcn` → leave defaults → **Next** → **Create**.
4. Open `workflow-vcn` → under **Subnets**, click **`public subnet-workflow-vcn`**.
5. Under **Security Lists**, click **`Default Security List for workflow-vcn`** → **Add Ingress Rules**:
   - **Rule 1 (HTTP / ACME):** Source CIDR `0.0.0.0/0`, IP Protocol `TCP`, Destination Port Range `80`, Description `HTTP Let's Encrypt`.
   - **Rule 2 (HTTPS / WSS):** Source CIDR `0.0.0.0/0`, IP Protocol `TCP`, Destination Port Range `443`, Description `HTTPS and Socket.IO`.
   - Click **Add Ingress Rules**. *(Keep port `5000` closed publicly — Caddy proxies internally!)*

### Step 3 — Create the Ubuntu 24.04 VM
1. Open **☰ Menu** → **Compute** → **Instances** → **Create instance**.
2. **Name:** `workflow-backend`
3. **Image and shape** → click **Edit**:
   - **Image:** **Change image** → **Canonical Ubuntu** → **Ubuntu 24.04 Minimal** (or Standard 24.04).
   - **Shape:** **Change shape** → **Ampere** → **`VM.Standard.A1.Flex`** (`1` OCPU, `6` GB RAM — shows *Always Free-eligible*).
     - *If you see "Out of host capacity":* choose **Specialty and previous generation** → **`VM.Standard.E2.1.Micro`** (AMD, 1 GB RAM, *Always Free-eligible*).
4. **Networking:** Select `workflow-vcn` and `public subnet-workflow-vcn`; ensure **Assign a public IPv4 address** is selected.
5. **Add SSH keys:** Select **Generate a key pair for me** → click **Save private key** (keep `.key` file safe) — or paste your own SSH public key.
6. **Boot volume:** Leave default (~47–50 GB, Always Free-eligible).
7. Click **Create** and wait until status turns **RUNNING**.

### Step 4 — Attach a Reserved Public IP (Static `/32`)
1. On the `workflow-backend` instance page, scroll left-side **Resources** → **Attached VNICs**.
2. Click the primary VNIC name → **Resources** → **IPv4 Addresses**.
3. Click the **⋮** menu next to the primary IPv4 → **Edit**.
4. Select **No public IP** → **Update**, wait 2 seconds, then click **⋮ → Edit** again → select **Reserved public IP** → **Create new reserved public IP** → name `workflow-backend-ip` → **Update**.
5. Copy that static IPv4 address (this is your permanent `/32` IP!).

### Step 5 — Allowlist Only `<VM_IP>/32` in MongoDB Atlas
1. Go to **MongoDB Atlas → Org `rajan's Org - 2025-04-04` → Project `streamify` → Security → Network Access**.
2. Click **+ Add IP Address** → enter **`<VM_IP>/32`** (comment: `Oracle Mumbai WorkFlow backend`) → **Confirm**.
3. **Do NOT add `0.0.0.0/0`.** Existing `workflow-production` DB user remains unchanged (`readWrite` on `workflow`).

### Step 6 — Deploy Backend + Caddy on the VM
From your laptop terminal (PowerShell or bash):
```bash
ssh -i path/to/ssh-key.key ubuntu@<VM_IP>
```
On the VM:
```bash
git clone -b master https://github.com/rajangohel41/WorkFlow.git
cd WorkFlow/backend/deploy/oracle
cp .env.production.example .env
nano .env   # Fill in real MONGODB_URI (URL-encode password!), openssl JWT secrets, BLOB_READ_WRITE_TOKEN, API_DOMAIN
./setup.sh
```
- **Free domain:** If IP is `129.154.10.20`, set `API_DOMAIN=129-154-10-20.sslip.io` (zero signup needed).
- **Generate JWT secrets on VM:** `openssl rand -hex 32` (run twice for distinct access & refresh secrets).
- `setup.sh` runs `chmod 600 .env`, blocks leftover placeholders, adds a 2 GB swapfile, installs Docker if missing, opens `80`/`443` **before** any `REJECT`/`DROP` rule in `iptables`, builds the multi-arch container, and starts Express + Caddy.

### Step 7 — Verify Before Cutting Over Frontend
```bash
curl https://<API_DOMAIN>/health               # Expect 200 {"ok":true,"status":"healthy"}
curl https://<API_DOMAIN>/ready                # Expect 200 {"ok":true,"status":"ready","db":"connected"}
curl -i https://<API_DOMAIN>/api/v1/auth/me    # Expect 401 (NOT 500 or 503)
```

### Step 8 — Cut Over Frontend (I Will Do This Once You Share `<API_DOMAIN>`)
1. Update `frontend/vercel.json` `/api/v1/:path*` and `/uploads/:path*` destinations to `https://<API_DOMAIN>`.
2. Set `VITE_SOCKET_URL=https://<API_DOMAIN>` on Vercel `workflow-project` and confirm Branch Tracking is `master`.
3. Verify `workflow-project` `VITE_GOOGLE_CLIENT_ID` matches backend `GOOGLE_CLIENT_ID`, and `https://workflow-project-mu.vercel.app` is in Google Cloud **Authorized JavaScript origins**.
4. Test live Signup, Login, Logout, Refresh persistence, Google Login, Blob upload/download, and Socket.IO end-to-end.
