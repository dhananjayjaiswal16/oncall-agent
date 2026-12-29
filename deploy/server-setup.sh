#!/usr/bin/env bash
# Prepares a fresh Ubuntu server. Safe to run again. Run it as root, or with sudo.
#   bash server-setup.sh oncall.example.dev
set -euo pipefail

site=${1:?give the domain name the page will be served at}
app=/opt/oncall-agent
[ "$(id -u)" = 0 ] || { echo "run this as root, or with sudo" >&2; exit 1; }

# The app belongs to an ordinary account. Where the provider gives only root, make one that the same
# SSH keys open.
owner=${SUDO_USER:-root}
if [ "$owner" = root ]; then
  owner=oncall
  id "$owner" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$owner"
  if [ -f /root/.ssh/authorized_keys ]; then
    home=$(getent passwd "$owner" | cut -d: -f6)
    install -d -m 700 -o "$owner" -g "$owner" "$home/.ssh"
    install -m 600 -o "$owner" -g "$owner" /root/.ssh/authorized_keys "$home/.ssh/authorized_keys"
  fi
fi

apt-get update
apt-get install -y docker.io docker-compose-v2 docker-buildx git openssl ufw unattended-upgrades

if [ ! -f /etc/docker/daemon.json ]; then
  echo '{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }' \
    >/etc/docker/daemon.json
  systemctl restart docker
fi
systemctl enable --now docker
usermod -aG docker "$owner"

# Keys only from now on, but never before there is a key to get in with. The first file read wins,
# so this has to sort ahead of the ones the image ships.
home=$(getent passwd "$owner" | cut -d: -f6)
if [ -s "$home/.ssh/authorized_keys" ]; then
  install -d /etc/ssh/sshd_config.d
  printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' \
    >/etc/ssh/sshd_config.d/00-oncall-agent.conf
  systemctl try-reload-or-restart ssh
else
  echo "warning: $owner has no SSH key, so password logins stay on" >&2
fi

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

echo "Done. Next: put your Gemini key in $app/.env, then sign in again as $owner and run"
echo "  cd $app && docker compose up -d --build --wait"
