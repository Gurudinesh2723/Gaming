# Deploying Proxplay on our own server

**One folder, one program, one port.** The React website is a set of built files (`apps/web/dist`), so it needs no
program or port of its own: the server serves it together with the API.

```
visitor ──https──▶ nginx (443) ──▶ proxplay on 127.0.0.1:1360 ──▶ React pages  (apps/web/dist)
                                                              └─▶ API /api/*  ──▶ PostgreSQL
```

| Part | Where | Reachable from |
|---|---|---|
| nginx | ports 80 and 443 | the internet (your domain, https) |
| `proxplay` (`apps/server/dist/index.js`) | `PORT` = **1360**, `HOST=127.0.0.1` | this machine only (nginx) |
| PostgreSQL | port 5432 | this machine only |

Every setting (port, passwords, database address, keys) is in **one file: `.env`** in the folder. Nothing secret is
in the code, the release package or `deploy/ecosystem.config.cjs`.

## Server requirements

- Linux with **Node.js 24** and **pm2** (`npm install -g pm2`)
- SSH or a hosting panel that can run commands: FTP alone can copy files but cannot start the program
- PostgreSQL 13 or newer with an **empty** database for the platform
- nginx with a certificate (certbot) for https

## 1. Make the release (on the development PC)

```sh
npm run release
```

Builds the React website and the server and writes `release/proxplay-<date>/` plus `release/proxplay-<date>.zip`:
one folder with everything, including the production packages. It never contains `.env`, databases or agent keys,
and it is scanned for every secret value of the local settings files before the command finishes.

## 2. Upload

- Use **SFTP or FTPS**, never plain FTP (plain FTP sends passwords and files unencrypted).
- Put the folder **outside the public web folder**, for example `/srv/proxplay`, never inside `public_html`,
  `htdocs` or `www`: there, anyone could download `.env`.
- Upload the zip and unzip it on the server (much faster than 5,000 separate files).

## 3. Settings

In the folder on the server:

```sh
cp .env.example .env
nano .env          # fill in every value
chmod 600 .env     # only the app account can read it
```

Required: `TOKEN_SECRET` (`openssl rand -hex 32`, never change it later), `ADMIN_EMAIL`, `ADMIN_PASSWORD` (12+
characters), `PUBLIC_WEB_URL` (the https address), `DATABASE_URL`.

`DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/DBNAME"`: keep the double quotes; write special characters in the
password as `@` = `%40`, `#` = `%23`, `:` = `%3A`, `/` = `%2F`, `%` = `%25`. If the database runs on another machine,
add `?sslmode=require` at the end.

## 4. Check before starting

```sh
npm run check
```

Checks every setting without printing any value, then connects to the database **read only**: version, encryption,
existing tables and permission to create tables. Fix every ERROR before starting.

## 5. Start

```sh
pm2 start deploy/ecosystem.config.cjs
pm2 save && pm2 startup        # start again after a reboot
pm2 logs proxplay              # follow the log
```

The first start on an empty database creates all tables and the demo content (a few minutes). Then
`curl http://127.0.0.1:1360/api/health` returns `"ok":true`.

## 6. Domain and https (nginx)

`/etc/nginx/sites-available/proxplay`:

```nginx
server {
  listen 443 ssl http2;
  server_name proxplay.example;            # your domain
  # ssl_certificate / ssl_certificate_key: added by certbot

  client_max_body_size 1m;

  location / {
    proxy_pass http://127.0.0.1:1360;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Connection "";
    proxy_buffering off;                   # live match streams
    proxy_read_timeout 1h;
  }
}
server { listen 80; server_name proxplay.example; return 301 https://$host$request_uri; }
```

Then `ln -s /etc/nginx/sites-available/proxplay /etc/nginx/sites-enabled/`, `certbot --nginx -d proxplay.example`,
`nginx -t && systemctl reload nginx`.

## 7. Firewall

Open only 22 (SSH), 80 and 443. Port 1360 listens on 127.0.0.1 only, and PostgreSQL (5432) stays closed to the
internet.

## Updating to a new release

Unzip the new release next to the old one, copy `.env` into it, run `npm run check`, then in the new folder:
`pm2 delete proxplay && pm2 start deploy/ecosystem.config.cjs && pm2 save`. Keep the old folder until the new one
runs well: going back is the same commands in the old folder.

## Security checklist

- [ ] Folder and `.env` outside any public web folder, `chmod 600 .env`, uploaded over SFTP/FTPS only
- [ ] `npm run check` shows no ERROR
- [ ] Database and admin passwords are new (never shared in chat or email)
- [ ] Firewall: only 22, 80, 443 open
- [ ] https works and http redirects to https
- [ ] `WALLET_MODE=off` (or devnet for testing) until the mainnet wallet keys are set and reviewed
