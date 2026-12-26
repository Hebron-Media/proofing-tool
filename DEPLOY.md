# Deploying to a Hostinger VPS (Ubuntu 24.04)

A step-by-step guide for the developer. It takes about 30–45 minutes.

## What you need

- SSH access to the VPS as `root` (hPanel → VPS → Overview shows the IP; hPanel also has a browser terminal)
- A (sub)domain for the tool, e.g. `proofing.example.com`
- Its DNS **A record** pointing to the VPS IPv4 address (hPanel → Domains → DNS / Nameservers)

> **Before you start:** this VPS was set up from the "Ubuntu 24.04 with Magento 2" template.
> Check with the owner whether the Magento store is in use. If it is, keep its web server
> running and add the proofing tool as an extra site (option B below). Do not reinstall the VPS without the owner's approval.

## 1. Install Docker

```bash
curl -fsSL https://get.docker.com | sh
docker --version && docker compose version
```

## 2. Get the code

```bash
cd /opt
git clone https://github.com/<OWNER>/<REPO>.git proofing-tool
cd proofing-tool
```

## 3. Configure

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

Set at least:

| Setting | Value |
| --- | --- |
| `PUBLIC_URL` | `https://proofing.example.com` |
| `JWT_SECRET` | output of `openssl rand -hex 32` |
| `DB_PASSWORD` | output of `openssl rand -hex 24` |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | first admin login (change the password after first sign-in) |
| `SECURE_COOKIES` | `true` (site is served over HTTPS) |
| `SMTP_*` | optional; a Hostinger mailbox works (host `smtp.hostinger.com`, port 587) |

## 4. Start

```bash
docker compose up -d --build      # first build takes 5–10 minutes
docker compose ps                 # app and db should be "running"/"healthy"
curl -s http://127.0.0.1:3090/api/health    # → {"ok":true}
```

The app listens on `127.0.0.1:3090` (set by `APP_PORT` in `.env`), so it is only reachable from the server itself. Put a web server with HTTPS in front of it (step 5).
If that port is taken, change `APP_PORT` and use the same port in step 5.

## 5. HTTPS in front of the app

Check what already uses ports 80/443: `ss -ltnp | grep -E ':80|:443'`

### Option A: nothing on 80/443 (clean server). Use Caddy (automatic HTTPS)

```bash
apt-get install -y caddy
cat > /etc/caddy/Caddyfile <<'EOF'
proofing.example.com {
    request_body {
        max_size 350MB
    }
    reverse_proxy 127.0.0.1:3090
}
EOF
systemctl reload caddy
```

### Option B: nginx already running (e.g. Magento). Add a site

```bash
cat > /etc/nginx/sites-available/proofing.conf <<'EOF'
server {
    listen 80;
    server_name proofing.example.com;
    client_max_body_size 350m;
    location / {
        proxy_pass http://127.0.0.1:3090;   # your APP_PORT
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
    }
}
EOF
ln -s /etc/nginx/sites-available/proofing.conf /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
apt-get install -y certbot python3-certbot-nginx
certbot --nginx -d proofing.example.com
```

If the server uses Apache instead (`apache2ctl -S` shows it):

```bash
a2enmod proxy proxy_http headers ssl
cat > /etc/apache2/sites-available/proofing.conf <<'CONF'
<VirtualHost *:80>
    ServerName proofing.example.com
    ProxyPreserveHost On
    ProxyPass / http://127.0.0.1:3090/
    ProxyPassReverse / http://127.0.0.1:3090/
    RequestHeader set X-Forwarded-Proto "https" env=HTTPS
    LimitRequestBody 0
</VirtualHost>
CONF
a2ensite proofing && systemctl reload apache2
apt-get install -y certbot python3-certbot-apache && certbot --apache -d proofing.example.com
```

## 6. Firewall

Allow only SSH (22), HTTP (80) and HTTPS (443). Do this either in hPanel → VPS → Security → Firewall,
or with ufw:

```bash
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw enable
```

The app is bound to `127.0.0.1`, so Docker does not expose it publicly even though Docker can bypass ufw.

## 7. Check

Open `https://proofing.example.com`, sign in as the admin, add a user, create a project, and upload a Word file, a PDF and a JPG.
Each should show pages within a minute.

## Updating later

```bash
cd /opt/proofing-tool && git pull && docker compose up -d --build
```

## Backups

- Database: `docker compose exec db pg_dump -U proofing proofing | gzip > /root/proofing-$(date +%F).sql.gz`
- Files: the `files` Docker volume (`docker volume inspect proofing-tool_files` shows its path), or the folder set in `STORAGE_PATH`
- Turn on Hostinger's weekly VPS backups in hPanel as well.

## Troubleshooting

### Common errors and fixes

| Error you see | Cause | Fix |
| --- | --- | --- |
| `Vite requires Node.js version 20.19+`, `Unsupported engine`, or syntax errors during `npm run build` | Ubuntu's own `apt install nodejs` gives Node 18, which is too old | Use the Docker setup (recommended), or install Node 22 from NodeSource: `curl -fsSL https://deb.nodesource.com/setup_22.x -o ns.sh && bash ns.sh && apt-get install -y nodejs` |
| `Could not connect to PostgreSQL` / `ECONNREFUSED 5432` | No PostgreSQL, or the app was pointed at Magento's MySQL | The app needs **PostgreSQL** (MySQL is not supported). The Docker setup includes it. |
| `Bind for 127.0.0.1:3090 failed: port is already allocated` | Another program uses that port | Set a free `APP_PORT` in `.env`, run `docker compose up -d`, and point the web server at it |
| Sign-in shows "Cross-site request blocked" | `PUBLIC_URL` does not match the address in the browser | Set `PUBLIC_URL` to exactly what users type (e.g. `https://proofing.example.com`), then `docker compose up -d` |
| Sign-in seems to work but you land back on the login page | Older version, tested over plain `http://` with `SECURE_COOKIES=true` | Fixed in the current version (`git pull`, then rebuild). Serve over HTTPS for real use. |
| `soffice` not found, or Word uploads show "could not be processed" | LibreOffice missing (only when running without Docker) | `apt-get install -y libreoffice-writer-nogui poppler-utils fonts-liberation fonts-dejavu` |
| `E: Unable to locate package ...` during `docker compose build` | Temporary Debian mirror problem | Run the build again; if it persists, remove the failing font package from the `Dockerfile` |
| `413 Request Entity Too Large` on upload | Web server upload limit | `client_max_body_size 350m;` (nginx) or `LimitRequestBody 0` (Apache) |
| Emails not sent | SMTP not set, or wrong port | Hostinger mail: `SMTP_HOST=smtp.hostinger.com`, `SMTP_PORT=465`, the full email address as `SMTP_USER` |

### Other checks

| Problem | Check |
| --- | --- |
| Site does not load | `docker compose ps`, `docker compose logs app --tail 100` |
| Word files fail | `docker compose logs app` for LibreOffice errors; re-save the file as .docx |
| Upload fails for big files | raise `client_max_body_size` (nginx) / `max_size` (Caddy) and `MAX_UPLOAD_MB` |
| Can't sign in after deploy | `SECURE_COOKIES=true` needs HTTPS; use `false` only for a quick HTTP test |
