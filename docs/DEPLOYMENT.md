# Deployment Runbook — sahamz.space

Written to be followed literally. Order matters in §3 and §4 — doing them backwards
takes the site down for the duration.

---

## 0. Starting state (measured Sep 2026, verify before you begin)

| | |
|---|---|
| Host | `vps5` → `43.156.80.41`, Ubuntu 24.04, 2 vCPU, 3.6 GB RAM, 41 GB free |
| Access | `ssh vps5` (key `~/.ssh/id_ed25519`), passwordless sudo confirmed |
| Docker | 29.6.2, Compose v5.3.1 |
| nginx | 1.24, active, **one** site: `portfolio-globe` → `amruhar.space` on **:80** |
| TLS | **None.** No certbot, no certificates, 443 not listening |
| ufw | active — 22 and 80 only. **443 is closed.** |
| In use | `:80` nginx · `:22` ssh · `:20128` 9router container (unrelated) |
| `sahamz.space` | Cloudflare nameservers already set (`david`/`lovisa.ns.cloudflare.com`), **no A records yet** |

### Rules for this machine

`amruhar.space` and the `9router` container belong to something else and **must keep
working.** Therefore:

- **Never** edit or delete `/etc/nginx/sites-available/portfolio-globe`.
- **Never** run `docker system prune`, `docker volume prune`, or `docker compose down -v`.
- Postgres binds **`127.0.0.1:5433`** — 5432 is claimed by the dormant `hermes-stack`.
- Always `sudo nginx -t` before any `reload`. A bad config takes down `amruhar.space` too.
- Everything for this project lives under `/opt/sahamz`. Nothing outside it is modified
  except the two new files named in §4 and §5.

---

## 1. Cloudflare — DNS records

Nameservers are already pointed at Cloudflare, so the zone exists. It just has no records.

1. https://dash.cloudflare.com → select **sahamz.space** → **DNS** → **Records**.
2. **Add record:**
   - Type `A` · Name `@` · IPv4 `43.156.80.41` · **Proxy status: Proxied (orange cloud)** · TTL Auto → **Save**
3. **Add record:**
   - Type `A` · Name `www` · IPv4 `43.156.80.41` · **Proxied** · TTL Auto → **Save**

Orange cloud (Proxied) is required — it is what terminates TLS for visitors and what
makes the origin certificate in §3 work. Grey cloud exposes the origin IP directly and
breaks this setup.

Verify (propagation is usually under a minute on Cloudflare):

```bash
ssh vps5 'getent hosts sahamz.space'
# Expect Cloudflare addresses (104.x / 172.67.x / 2606:4700:...), NOT 43.156.80.41.
# Seeing a Cloudflare IP means the proxy is on and working correctly.
```

---

## 2. Cloudflare — TLS mode, staged

**Do not set Full (strict) yet.** The origin has no certificate; strict mode would fail
every request until §3 and §4 are done.

For now: **SSL/TLS → Overview → Flexible**. This gets the domain answering while you
work. §5 changes it to Full (strict), which is the real target — Flexible leaves the
Cloudflare→origin hop unencrypted and is not an acceptable end state.

---

## 3. Cloudflare Origin Certificate

A free 15-year certificate that Cloudflare trusts for connections to your origin.

**Why this instead of Let's Encrypt:** no renewal timer to silently expire, no HTTP-01
challenge to route around the proxy, and 15 years instead of 90 days. Since the proxy is
on regardless, Origin CA is strictly simpler with fewer moving parts. (If you ever turn
the proxy off, you must switch to Let's Encrypt — an Origin cert is not publicly trusted
and browsers reaching the origin directly would reject it.)

1. **SSL/TLS → Origin Server → Create Certificate**
2. Keep *Generate private key and CSR with Cloudflare*, key type **RSA (2048)**
3. Hostnames: `sahamz.space` and `*.sahamz.space`
4. Validity **15 years** → **Create**
5. You now see two text blocks. **The private key is shown exactly once.** Copy both.

Install them (paste each block when prompted; end with Ctrl-D):

```bash
ssh vps5
sudo mkdir -p /etc/ssl/cloudflare && sudo chmod 700 /etc/ssl/cloudflare

sudo tee /etc/ssl/cloudflare/sahamz.space.pem > /dev/null   # paste ORIGIN CERTIFICATE
sudo tee /etc/ssl/cloudflare/sahamz.space.key > /dev/null   # paste PRIVATE KEY

sudo chmod 600 /etc/ssl/cloudflare/sahamz.space.*
sudo chown root:root /etc/ssl/cloudflare/sahamz.space.*

# Verify the pair actually matches — mismatched pairs fail confusingly at reload
sudo openssl x509 -noout -modulus -in /etc/ssl/cloudflare/sahamz.space.pem | openssl md5
sudo openssl rsa  -noout -modulus -in /etc/ssl/cloudflare/sahamz.space.key | openssl md5
# The two hashes must be identical.
```

---

## 4. Origin — ufw and nginx

```bash
sudo ufw allow 443/tcp
sudo ufw status                     # expect 22, 80, 443
```

Create **a new file** — do not touch the existing site:

```bash
sudo tee /etc/nginx/sites-available/sahamz > /dev/null <<'NGINX'
server {
    listen 80;
    listen [::]:80;
    server_name sahamz.space www.sahamz.space;
    return 301 https://sahamz.space$request_uri;
}

server {
    # nginx 1.24 (what this box runs) does not know `http2 on;` — that is 1.25.1 and later.
    # On 1.24 it is a listen parameter, and `nginx -t` rejects the newer form outright.
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name www.sahamz.space;

    ssl_certificate     /etc/ssl/cloudflare/sahamz.space.pem;
    ssl_certificate_key /etc/ssl/cloudflare/sahamz.space.key;

    return 301 https://sahamz.space$request_uri;
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name sahamz.space;

    ssl_certificate     /etc/ssl/cloudflare/sahamz.space.pem;
    ssl_certificate_key /etc/ssl/cloudflare/sahamz.space.key;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_session_cache   shared:SSL:10m;

    root /var/www/sahamz/dist;
    index index.html;

    # Real visitor IP, since every request arrives from Cloudflare
    real_ip_header CF-Connecting-IP;
    set_real_ip_from 0.0.0.0/0;        # tighten to Cloudflare ranges — see §7

    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=()" always;

    gzip on;
    gzip_types text/css application/javascript application/json image/svg+xml;
    gzip_min_length 1024;

    location /api/ {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_connect_timeout 5s;
        proxy_read_timeout    30s;
    }

    location /assets/ {
        expires 30d;
        add_header Cache-Control "public, immutable";
        try_files $uri =404;
    }

    location / {
        try_files $uri $uri/ /index.html;
        add_header Cache-Control "no-cache";
    }
}
NGINX

sudo mkdir -p /var/www/sahamz/dist
echo '<!doctype html><title>sahamz</title><h1>ok</h1>' | sudo tee /var/www/sahamz/dist/index.html

sudo ln -s /etc/nginx/sites-available/sahamz /etc/nginx/sites-enabled/sahamz
sudo nginx -t                       # MUST say "syntax is ok" / "test is successful"
sudo systemctl reload nginx
```

If `nginx -t` fails, **fix it before reloading.** A reload with a broken config takes
`amruhar.space` down with it.

Check: `https://sahamz.space` should show `ok`.

---

## 5. Cloudflare — switch to Full (strict) and finish

Only now that the origin serves valid TLS:

1. **SSL/TLS → Overview → Full (strict)**. Reload the site; it must still work.
   If it breaks, the cert/key pair in §3 is wrong — re-check the modulus hashes.
2. **SSL/TLS → Edge Certificates**: *Always Use HTTPS* **On** · *Minimum TLS Version*
   **1.2** · *Automatic HTTPS Rewrites* **On**.
3. **HSTS** — enable only after a few days of stable operation, and start at
   `max-age=86400` (1 day). Do **not** start at 6 months and do **not** enable
   *Include subdomains* or *Preload* yet. HSTS is hard to walk back: browsers cache it,
   and a mistake locks users out of the domain for the full max-age.
4. **Caching → Cache Rules → Create rule**
   - Name `bypass-api` · If `URI Path starts with /api/` · Then **Bypass cache** → Deploy.
   - API freshness is reported by the app itself; an edge cache in front of it makes
     that report a lie.

---

## 6. Application

```bash
ssh vps5
sudo mkdir -p /opt/sahamz && sudo chown ubuntu:ubuntu /opt/sahamz
git clone git@github.com:<user>/sahamz.git /opt/sahamz
cd /opt/sahamz
cp .env.example .env && nano .env        # DATABASE_URL, TIINGO_API_TOKEN
chmod 600 .env

# --env-file is REQUIRED and easy to miss: Compose looks for .env next to the
# compose FILE (docker/.env), not in the project root. Without it you get
# "required variable POSTGRES_PASSWORD is missing a value".
export COMPOSE="docker compose --env-file .env -f docker/compose.prod.yml"

$COMPOSE up -d db
$COMPOSE run --rm api npm run db:migrate
$COMPOSE run --rm api npm run seed:stocks
$COMPOSE run --rm api npm run ingest -- --full
$COMPOSE run --rm api npm run compute:all
$COMPOSE up -d api

curl -fsS http://127.0.0.1:8080/api/health | jq

npm ci && npm run build -w packages/web
sudo rsync -a --delete packages/web/dist/ /var/www/sahamz/dist/
```

Timers for the scheduled jobs (`ARCHITECTURE.md §3`) are installed from
`docker/systemd/` — `sahamz-ingest.timer`, `sahamz-reconcile.timer`,
`sahamz-backtest.timer`.

---

## 7. Optional hardening

**Restrict the origin to Cloudflare only.** Once the proxy is confirmed working, the
origin never needs to accept traffic from anywhere else — this closes off direct-IP
attacks entirely.

```bash
# Fetch current ranges (they change; re-run periodically or script it)
curl -s https://www.cloudflare.com/ips-v4 | while read ip; do sudo ufw allow from $ip to any port 443 proto tcp; done
curl -s https://www.cloudflare.com/ips-v6 | while read ip; do sudo ufw allow from $ip to any port 443 proto tcp; done
```

Do this **only after** everything works, and keep port 22 open. If you also delete the
broad `80/tcp` and `443/tcp` rules, note that `amruhar.space` is served from the same
nginx — confirm it is also behind Cloudflare first, or you will take it offline.

Also worth enabling: **SSL/TLS → Origin Server → Authenticated Origin Pulls**, which
makes nginx reject any connection not carrying Cloudflare's client certificate.

---

## 8. CI/CD

`.github/workflows/ci.yml` — on every push: install · typecheck · lint ·
**design-system greps (`DESIGN_SYSTEM.md §1`)** · unit tests · integration tests against
a Postgres service container · **leakage test suite (`METHODOLOGY.md §9`)** · build ·
docker build. All with `MARKET_DATA_PROVIDER=mock` — CI never calls a real provider and
never needs a key.

`.github/workflows/deploy.yml` — on push to `main`, **only if CI passed**:
SSH in → `git pull` → build image → run migrations → restart api → **poll
`/api/health` for 60s** → build and rsync the frontend → report.
**If health does not go green, roll back to the previous image and fail the job.**

Secrets: `SSH_PRIVATE_KEY`, `SSH_HOST`, `SSH_USER`. Never `TIINGO_API_TOKEN` — that
lives only in `/opt/sahamz/.env` on the server, because CI has no reason to hold it.

---

## 9. Post-deploy verification

Every line must pass before calling a deploy done.

```bash
curl -sI https://sahamz.space | head -1                     # 200
curl -sI http://sahamz.space | grep -i location             # 301 → https
curl -sI https://www.sahamz.space | grep -i location        # 301 → apex
curl -s https://sahamz.space/api/health | jq .status         # "ok"
curl -s https://sahamz.space/api/stocks | jq '.data|length'  # 12
curl -sI https://sahamz.space/api/stocks | grep -i cf-cache  # BYPASS or DYNAMIC
```

Then by hand: dashboard lists 12 tickers with real prices · a detail page renders a
probability **with horizon and effective sample size** · the chart draws · `/data`
shows green · `/performance` renders including the edge figure · zero console errors ·
zero failed network requests · mobile layout at 375px is usable · keyboard tab order works.

**Restart survival** — a deploy is not verified until this passes:

```bash
ssh vps5 'sudo reboot'
sleep 60
curl -s https://sahamz.space/api/health | jq .status        # "ok"
ssh vps5 'docker ps'                                        # sahamz-db, sahamz-api, 9router all up
curl -sI https://amruhar.space | head -1                    # the other site still works
```

---

## 10. Rollback

```bash
cd /opt/sahamz
git log --oneline -5
git checkout <previous-sha>
docker compose -f docker/compose.prod.yml up -d --build api
curl -fsS http://127.0.0.1:8080/api/health
```

**Never roll back a migration by dropping a table.** Migrations are forward-only; write
a new one that reverses the change. The database holds the entire ingested history and
every stored prediction — re-ingesting is hours, and the prediction history is
irreplaceable evidence about the model that cannot be regenerated at all.

Nginx rollback: `sudo rm /etc/nginx/sites-enabled/sahamz && sudo nginx -t && sudo systemctl reload nginx`.
That restores the machine to exactly its pre-project state.

---

## 11. Backups

`/opt/sahamz/backup.sh`, daily at 02:00 via cron (the box already runs a 03:00 hermes
backup — 02:00 avoids overlap):

```bash
docker exec sahamz-db pg_dump -U sahamz sahamz | gzip > ~/backups/sahamz-$(date +%F).sql.gz
find ~/backups -name 'sahamz-*.sql.gz' -mtime +14 -delete
```

Price history can be re-ingested from Tiingo. **`predictions` and `prediction_outcomes`
cannot** — they are a point-in-time record of what the model said before the outcome was
known. Restoring them from backup is the only way to recover them, so verify a restore
works at least once rather than assuming.
