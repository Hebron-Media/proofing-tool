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
curl -s http://127.0.0.1:8080/api/health    # → {"ok":true}
```

The app listens on port 8080. Keep it private and put a web server with HTTPS in front of it.
To bind it to localhost only, change `'8080:8080'` to `'127.0.0.1:8080:8080'` in `docker-compose.yml`.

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
    reverse_proxy 127.0.0.1:8080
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
        proxy_pass http://127.0.0.1:8080;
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

(If the server uses Apache instead, create the equivalent virtual host with `ProxyPass / http://127.0.0.1:8080/`.)

## 6. Firewall

Allow only SSH (22), HTTP (80) and HTTPS (443). Do this either in hPanel → VPS → Security → Firewall,
or with ufw:

```bash
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw enable
```

Note: Docker can bypass ufw for published ports. Binding the app to `127.0.0.1:8080` (step 4) avoids exposing it.

## 7. Check

Open `https://proofing.example.com`, sign in as the admin, add a user, create a project, and upload a Word file, a PDF and a JPG.
Each should show pages within a minute.

## Updating later

```bash
cd /opt/proofing-tool && git pull && docker compose up -d --build
```

## Backups

- Database: `docker compose exec db pg_dump -U proofing proofing | gzip > /root/proofing-$(date +%F).sql.gz`
- Files: the `files` Docker volume (`docker volume inspect proofing-tool_files` shows its path)
- Turn on Hostinger's weekly VPS backups in hPanel as well.

## Troubleshooting

| Problem | Check |
| --- | --- |
| Site does not load | `docker compose ps`, `docker compose logs app --tail 100` |
| Word files fail | `docker compose logs app` for LibreOffice errors; re-save the file as .docx |
| Upload fails for big files | raise `client_max_body_size` (nginx) / `max_size` (Caddy) and `MAX_UPLOAD_MB` |
| Can't sign in after deploy | `SECURE_COOKIES=true` needs HTTPS; use `false` only for a quick HTTP test |
