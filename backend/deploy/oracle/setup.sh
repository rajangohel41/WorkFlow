#!/usr/bin/env bash
set -euo pipefail

# Idempotent setup script for Ubuntu 22.04/24.04 on Oracle Cloud Always Free (ARM64 or AMD64).
# Run from: backend/deploy/oracle

if [[ ! -f .env ]]; then
  echo "ERROR: Missing .env file. Copy .env.production.example to .env and fill in real values first."
  exit 1
fi

# 1. Create a 2 GB swapfile if missing (important safety net for 1 GB E2.1.Micro VMs)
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
  echo "Docker installed. If permission denied below, log out and back in, then re-run ./setup.sh"
fi

# 3. Open HTTP/HTTPS in Oracle Ubuntu iptables (Oracle images block 80/443 by default)
if command -v iptables >/dev/null 2>&1; then
  sudo iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 6 -p tcp --dport 80 -j ACCEPT
  sudo iptables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 6 -p tcp --dport 443 -j ACCEPT
  if command -v netfilter-persistent >/dev/null 2>&1; then
    sudo netfilter-persistent save
  fi
fi

# 4. Build and start WorkFlow backend + Caddy HTTPS reverse proxy
echo "Building and starting WorkFlow backend + Caddy..."
docker compose up -d --build
docker compose ps

echo "Done! Check readiness after adding this VM's Reserved Public IP (/32) in MongoDB Atlas:"
echo "  curl https://$(grep '^API_DOMAIN=' .env | cut -d= -f2)/health"
echo "  curl https://$(grep '^API_DOMAIN=' .env | cut -d= -f2)/ready"
