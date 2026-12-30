#!/usr/bin/env bash
set -euo pipefail

# Idempotent setup script for Ubuntu 22.04/24.04 on Oracle Cloud Always Free (ARM64 or AMD64).
# Run from: backend/deploy/oracle

if [[ ! -f .env ]]; then
  echo "ERROR: Missing .env file. Copy .env.production.example to .env and fill in real values first."
  exit 1
fi

# Lock down secret file permissions
chmod 600 .env

# Fail fast if active (non-comment) lines still contain template placeholders (prevents Let's Encrypt rate-limit waste)
if grep -v '^[[:space:]]*#' .env | grep -qE 'REPLACE_WITH_|<USERNAME>|<PASSWORD>|203-0-113-10\.sslip\.io'; then
  echo "ERROR: .env still contains placeholder values (REPLACE_WITH_, <USERNAME>, <PASSWORD>, or 203-0-113-10.sslip.io)."
  echo "Edit .env with real production values before running ./setup.sh."
  exit 1
fi

API_DOMAIN="$(grep '^API_DOMAIN=' .env | head -n1 | cut -d= -f2- | tr -d '\r"' | xargs)"
if [[ -z "${API_DOMAIN}" ]]; then
  echo "ERROR: API_DOMAIN is empty in .env"
  exit 1
fi

# 1. Create a 2 GB swapfile if missing (essential safety net for 1 GB E2.1.Micro VMs)
if ! swapon --show | grep -q '/swapfile'; then
  echo "Creating 2 GB swapfile..."
  sudo fallocate -l 2G /swapfile || sudo dd if=/dev/zero of=/swapfile bs=1M count=2048
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

# 2. Install Docker Engine + Compose plugin if missing
if ! command -v docker >/dev/null 2>&1; then
  echo "Installing Docker Engine..."
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER"
fi

# Use sudo automatically if current shell doesn't yet have docker group membership
DOCKER_CMD=(docker)
if ! docker info >/dev/null 2>&1; then
  DOCKER_CMD=(sudo docker)
fi

# 3. Open TCP 80/443 in Oracle Ubuntu iptables BEFORE any REJECT/DROP rule
open_port() {
  local port="$1"
  if sudo iptables -C INPUT -p tcp -m state --state NEW -m tcp --dport "$port" -j ACCEPT 2>/dev/null \
    || sudo iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null; then
    return 0
  fi
  local reject_line
  reject_line="$(sudo iptables -L INPUT --line-numbers -n | awk '/REJECT|DROP/ {print $1; exit}')"
  if [[ -n "${reject_line}" ]]; then
    sudo iptables -I INPUT "${reject_line}" -p tcp -m state --state NEW -m tcp --dport "$port" -j ACCEPT
  else
    sudo iptables -A INPUT -p tcp -m state --state NEW -m tcp --dport "$port" -j ACCEPT
  fi
}

if command -v iptables >/dev/null 2>&1; then
  open_port 80
  open_port 443
  if command -v netfilter-persistent >/dev/null 2>&1; then
    sudo netfilter-persistent save
  else
    echo "NOTE: netfilter-persistent not installed. Run 'sudo apt-get install -y iptables-persistent && sudo netfilter-persistent save' to persist firewall rules across reboots."
  fi
fi

# 4. Build and start WorkFlow backend + Caddy HTTPS reverse proxy
echo "Building and starting WorkFlow backend + Caddy..."
"${DOCKER_CMD[@]}" compose up -d --build
"${DOCKER_CMD[@]}" compose ps

echo ""
echo "Done! Verify after adding this VM's Reserved Public IP (/32) in MongoDB Atlas:"
echo "  curl https://${API_DOMAIN}/health"
echo "  curl https://${API_DOMAIN}/ready"
echo "  curl -i https://${API_DOMAIN}/api/v1/auth/me   # expect 401"
