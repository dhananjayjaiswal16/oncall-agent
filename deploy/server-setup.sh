#!/usr/bin/env bash
# Prepares a fresh Ubuntu server. Safe to run again.
#   sudo bash server-setup.sh oncall.example.dev
set -euo pipefail

site=${1:?give the domain name the page will be served at}
owner=${SUDO_USER:?run this with sudo, from your own account}
app=/opt/oncall-agent

apt-get update
apt-get install -y docker.io docker-compose-v2 docker-buildx git openssl ufw unattended-upgrades

if [ ! -f /etc/docker/daemon.json ]; then
  echo '{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }' \
    >/etc/docker/daemon.json
  systemctl restart docker
fi
systemctl enable --now docker
usermod -aG docker "$owner"

ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

if [ ! -d "$app/.git" ]; then
  install -d -o "$owner" "$app"
  sudo -u "$owner" git clone https://github.com/dhananjayjaiswal16/oncall-agent.git "$app"
fi

secret() { openssl rand -hex 24; }
if [ ! -f "$app/.env" ]; then
  (
    umask 077
    cat >"$app/.env" <<END
COMPOSE_FILE=compose.yaml:compose.prod.yaml
SITE_ADDRESS=$site
# Add your Gemini key here, from https://aistudio.google.com
GEMINI_API_KEY=
# Signs you in on the page.
OPERATOR_PASSWORD=$(secret)
ACTION_TOKEN=$(secret)
SHOP_DB_PASSWORD=$(secret)
STORE_PASSWORD=$(secret)
API_DB_PASSWORD=$(secret)
WORKER_DB_PASSWORD=$(secret)
RUNNER_DB_PASSWORD=$(secret)
WORKER_USER=$(id -u "$owner"):$(id -g "$owner")
END
  )
  chown "$owner" "$app/.env"
fi

install -d -m 700 /var/backups/oncall-agent
echo "30 2 * * * root $app/deploy/nightly.sh >>/var/log/oncall-agent-nightly.log 2>&1" \
  >/etc/cron.d/oncall-agent

echo "Done. Next: put your Gemini key in $app/.env, then sign in again and run"
echo "  cd $app && docker compose up -d --build --wait"
