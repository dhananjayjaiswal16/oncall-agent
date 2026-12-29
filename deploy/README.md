# Deploying

One small server runs everything. Caddy is the only part reachable from outside, and gets its own
HTTPS certificate. Needs Ubuntu, 4 GB of memory and a domain name.

## Once

1. Point an `A` record for the domain at the server's address.
2. On the server:

   ```sh
   curl -fsSLO https://raw.githubusercontent.com/dhananjayjaiswal16/oncall-agent/main/deploy/server-setup.sh
   sudo bash server-setup.sh oncall.example.dev   # no sudo needed if you are root
   ```

   This installs Docker, closes every port but SSH and HTTPS, turns off password logins if you
   have an SSH key there, clones the repository to
   `/opt/oncall-agent` and writes `.env` there with new passwords. If you ran it as root, it also
   makes an account called `oncall` that your SSH key opens: use that one from then on.

3. Add `GEMINI_API_KEY` to `/opt/oncall-agent/.env`, sign in to the server again as your own account
   (or `oncall`), then:

   ```sh
   cd /opt/oncall-agent && docker compose up -d --build --wait
   ```

4. In the repository's settings on GitHub, under Actions variables, set `SITE_URL` to the page's
   address. A workflow then checks it every half hour, and GitHub emails you if it fails. GitHub
   pauses such schedules after 60 days without a commit.

## Afterwards

| To                 | Run                                                              |
| ------------------ | ---------------------------------------------------------------- |
| Put out new code   | `deploy/deploy.sh ubuntu@server` (from your own machine)         |
| Go back            | `deploy/deploy.sh ubuntu@server <commit>`                        |
| See what is wrong  | `docker compose ps` and `docker compose logs --tail 100 api`     |
| Stop model use     | `docker compose stop worker`                                     |
| Read your password | `grep OPERATOR_PASSWORD .env`                                    |
| Restore a backup   | `sudo deploy/restore.sh /var/backups/oncall-agent/<file>.sql.gz` |

The database only moves forwards: going back to code from before a schema change does not undo it.

A backup is made every night and kept for two weeks, on the same server. Copy one elsewhere now and
then, or rely on the provider's own backups. The same job empties the demo shop's orders and logs.

## What visitors can do

- Read incidents and watch them being investigated.
- Switch on one of four prepared faults: at most one every 30 minutes and eight a day. It switches
  itself off after ten minutes.
- Nothing else. Approving and rating need the operator password.

## Limits

- The model's free quota is protected by `GEMINI_DAILY_BUDGET` (100 requests) and
  `MAX_INVESTIGATIONS_PER_HOUR` (6). With no billing set up on the key, it cannot cost money.
- Open live views are limited to 12 per address and 200 in all.

`npm run test:production` runs this same setup on your own machine, on ports 4180 and 4443, without
the model worker, and removes it again.
