# Deploy Chitrapothi

Chitrapothi is one Docker container with a SQLite database in a volume. To use it on several devices and connect AI apps over MCP, run it on a VPS behind HTTPS at its own hostname, such as `https://chitrapothi.d3tech.agency`.

This guide is written so that you, or an agent with shell access to the VPS and access to Cloudflare, can follow it step by step. Step 4 is for the owner only.

## Choose a method

| Method | Use it when | Open ports | TLS |
| --- | --- | --- | --- |
| **A. Cloudflare Tunnel** (recommended) | The domain's DNS is on Cloudflare | SSH only | Cloudflare |
| **B. Caddy** | You want no Cloudflare proxy in the path | 22, 80, 443 | Caddy with Let's Encrypt |

Both methods use the same app setup in steps 1 to 4, then differ only in step 5.

## Rules every deployment must keep

The app rejects requests that break these rules. Most deployment problems come from one of them.

- **`APP_ORIGIN` is the exact public origin**, such as `https://chitrapothi.d3tech.agency`. Use HTTPS and no trailing slash. OAuth issuers, MCP resource URLs, and secure cookies all derive from it.
- **The proxy keeps the `Host` header** as the public hostname and passes `Origin` unchanged. Otherwise every request gets `Host not allowed` or `Origin not allowed`.
- **The container port stays on `127.0.0.1:3000`.** Only the tunnel or proxy on the same machine reaches it. `compose.yaml` already binds it this way.
- **The owner sets the password through an SSH tunnel.** The app accepts the first password only from the machine itself. It refuses setup through the public hostname.
- **Four paths must reach the app without challenges, login walls, or caching:** `/mcp`, `/oauth/register`, `/oauth/token`, and `/.well-known/*`. AI apps call them from their own servers. Do not put Cloudflare Access or another login in front of the hostname. The app has its own sign-in.
- **Share links must reach the app without challenges or login walls:** `/share/*` and `/api/share/*`. Clients open them without an account, and the app checks the link itself. A Cloudflare challenge or Access policy on these paths breaks every link you send.
- **Request bodies of up to 16 MiB must pass through.** Image uploads over MCP send up to 12 MiB of JSON.

## 1. Prepare the VPS

Use Ubuntu 24.04 LTS on x86-64 or ARM64, with at least 2 vCPUs, 2 GB of RAM, and 10 GB of disk. Screenshots and exports run headless Chromium inside the container, and the image build needs memory too.

Run as a sudo user:

```sh
sudo apt-get update && sudo apt-get -y upgrade
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
sudo ufw allow OpenSSH
sudo ufw --force enable
```

Log out and back in so the `docker` group applies. Check with `docker compose version`.

## 2. Copy the code

Clone the repository on the VPS:

```sh
sudo install -d -o "$USER" -g "$USER" /opt/chitrapothi
git clone https://github.com/d3agency/chitrapothi.git /opt/chitrapothi
```

To deploy uncommitted changes instead, copy the project from the owner's computer. Run this in the project directory there:

```sh
ssh user@vps 'sudo install -d -o "$USER" -g "$USER" /opt/chitrapothi'
rsync -az --delete \
  --exclude node_modules --exclude dist --exclude data --exclude test-results \
  --exclude .env --exclude .git --exclude .DS_Store \
  ./ user@vps:/opt/chitrapothi/
```

Replace `user@vps` with the SSH login. Do not copy `data/` or any `.sqlite` file unless you are moving an existing workspace. To move one, use a backup and the restore steps below.

## 3. Configure and start the app

On the VPS:

```sh
cd /opt/chitrapothi
printf 'APP_ORIGIN=https://chitrapothi.d3tech.agency\n' > .env
docker compose up -d --build
curl -fsS http://127.0.0.1:3000/api/session
```

Compose reads `.env` from the project directory. The first build takes a few minutes. Expect `{"configured":false,"authenticated":false}`. If `curl` returns an empty reply, wait a few seconds and try again. If it still fails, run `docker compose logs app`.

## 4. Set the password (owner only)

An agent must stop here and hand over to the owner. An agent must never choose, receive, or type the password.

On your own computer, open an SSH tunnel to the VPS:

```sh
ssh -N -L 127.0.0.1:3000:127.0.0.1:3000 user@vps
```

If port 3000 is busy on your computer, for example because Chitrapothi also runs locally, use `-L 127.0.0.1:4173:127.0.0.1:3000` and open port 4173 instead. The app accepts only ports 3000, 4173, and 5173 on localhost.

Open `http://127.0.0.1:3000` and set a unique password of at least 12 characters. Save it in your password manager. Press Ctrl+C to close the tunnel.

The agent then checks on the VPS that the password is set:

```sh
curl -fsS http://127.0.0.1:3000/api/session
```

Continue only when the reply contains `"configured":true`.

## 5A. Publish with Cloudflare Tunnel

The tunnel connects outward from the VPS to Cloudflare, so no inbound web ports open. Cloudflare serves HTTPS for the hostname.

### Create the tunnel

In the dashboard, open Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared. Name it `chitrapothi`. Add a public hostname (published application route) `chitrapothi` on `d3tech.agency` with service `http://127.0.0.1:3000`. Leave **HTTP Host Header** empty so the public hostname reaches the app. Cloudflare creates the DNS record.

To do the same with the API, use a token with **Account → Cloudflare Tunnel → Edit** and **Zone → DNS → Edit**. Set `CF_API_TOKEN`, `CF_ACCOUNT_ID`, and `CF_ZONE_ID` (for `d3tech.agency`) in the environment. Do not print them. Run these commands in bash with `jq` installed.

```sh
api=https://api.cloudflare.com/client/v4
auth=(-H "Authorization: Bearer $CF_API_TOKEN" -H 'Content-Type: application/json')

tunnel=$(curl -fsS "${auth[@]}" -X POST "$api/accounts/$CF_ACCOUNT_ID/cfd_tunnel" \
  -d '{"name":"chitrapothi","config_src":"cloudflare"}' | jq -r .result.id)

curl -fsS "${auth[@]}" -X PUT "$api/accounts/$CF_ACCOUNT_ID/cfd_tunnel/$tunnel/configurations" \
  -d '{"config":{"ingress":[{"hostname":"chitrapothi.d3tech.agency","service":"http://127.0.0.1:3000"},{"service":"http_status:404"}]}}'

curl -fsS "${auth[@]}" -X POST "$api/zones/$CF_ZONE_ID/dns_records" \
  -d "{\"type\":\"CNAME\",\"name\":\"chitrapothi\",\"content\":\"$tunnel.cfargotunnel.com\",\"proxied\":true}"

curl -fsS "${auth[@]}" "$api/accounts/$CF_ACCOUNT_ID/cfd_tunnel/$tunnel/token" | jq -r .result > tunnel-token
chmod 600 tunnel-token
```

The tunnel token is a secret. Copy `tunnel-token` to the VPS over SSH. Never paste it into chat or commit it.

### Run cloudflared on the VPS

Install cloudflared from Cloudflare's package repository and run it as a system service:

```sh
sudo mkdir -p --mode=0755 /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' |
  sudo tee /etc/apt/sources.list.d/cloudflared.list
sudo apt-get update && sudo apt-get install -y cloudflared
sudo cloudflared service install "$(cat tunnel-token)"
rm tunnel-token
systemctl status cloudflared --no-pager
```

Run cloudflared on the host, not as a container in the Compose network. The app trusts requests from that network for first-time setup.

### Adjust Cloudflare settings for the hostname

- Turn off **Rocket Loader** and **Email Address Obfuscation** for the hostname, with a Configuration Rule or zone-wide. Both inject scripts that the app's Content Security Policy blocks.
- Keep **Bot Fight Mode** off for the zone, because it can challenge AI apps calling `/mcp` and `/oauth/token`. On a paid plan, you can instead add a WAF custom rule that skips Super Bot Fight Mode and Browser Integrity Check for those four paths.
- Leave caching at the default. The app sends `Cache-Control: no-store` on every response.

## 5B. Publish with Caddy

Use this method when the hostname is **not** proxied by Cloudflare.

1. Create a DNS `A` record (and `AAAA` for IPv6) for `chitrapothi.d3tech.agency` pointing to the VPS. On Cloudflare, set it to **DNS only**.
2. Open the web ports with `sudo ufw allow 80,443/tcp`.
3. Install Caddy from its official repository. Follow the Debian and Ubuntu steps at https://caddyserver.com/docs/install.
4. Replace `/etc/caddy/Caddyfile` with:

```caddy
chitrapothi.d3tech.agency {
	request_body {
		max_size 16MB
	}
	reverse_proxy 127.0.0.1:3000
}
```

5. Run `sudo systemctl reload caddy`. Caddy gets a certificate, keeps the `Host` header, and adds `X-Forwarded-For`.

## 6. Verify the deployment

Run these checks from any machine. Every check must pass.

```sh
site=https://chitrapothi.d3tech.agency

curl -fsS "$site/api/session"
# {"configured":true,"authenticated":false}

curl -s -o /dev/null -w '%{http_code}\n' -X POST "$site/api/setup" \
  -H "Origin: $site" -H 'Content-Type: application/json' -d '{"password":"not-a-real-password"}'
# 403 or 409, never 200

curl -fsS "$site/.well-known/oauth-authorization-server" | jq -r .issuer
# https://chitrapothi.d3tech.agency

curl -s -D - -o /dev/null -X POST "$site/mcp" -H 'Content-Type: application/json' -d '{}' | grep -i -e '^HTTP' -e www-authenticate
# HTTP/2 401
# www-authenticate: Bearer resource_metadata="https://chitrapothi.d3tech.agency/.well-known/oauth-protected-resource/mcp", scope="designs"
```

Then the owner signs in at the hostname on a phone or laptop and opens a file. To connect an AI app, open **MCP** in the file list and follow [Connect an AI agent over MCP](README.md#connect-an-ai-agent-over-mcp). Use `https://chitrapothi.d3tech.agency/mcp` as the server URL. Check that one screenshot works: ask the agent to create a small design and call `get_screenshot`.

## Update to a new version

Back up first (see below). Then pull the new code and rebuild on the VPS:

```sh
cd /opt/chitrapothi
git pull --ff-only
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:3000/api/session
```

If the build fails, `docker compose up` stops before it replaces the container, and the previous version keeps serving. With `--wait`, the command also fails when the new container does not pass its health check within the start period. The image checks itself every 30 seconds by requesting `/api/session`. Check that the update actually went live with `docker compose ps`: the container must show `(healthy)`, and its creation time must be after the rebuild.

The image is built from an allowlist. `.dockerignore` excludes everything, then lets in only the files the build needs, and the `Dockerfile` copies only listed folders into the final image. When a change adds a top-level folder that the build imports or the server reads at runtime, such as `examples/`, add it to both files in the same PR. CI builds the image and smoke-tests it on every push, so a missing entry fails the PR instead of the next deploy.

To run the same smoke test before a deploy, run `scripts/docker-smoke.sh` from the project directory on any computer with Docker. It builds the image and starts it with `compose.yaml` as a separate Compose project, `chitrapothi-smoke`, on `127.0.0.1:3099`. Set `SMOKE_PORT` to use another port. It waits for the health check, then checks the editor page, `/api/session`, and a New file gallery preview image. Afterward it removes its own container and volume. It never touches the `designs` volume.

The `designs` volume keeps files, images, the password, and AI app connections. Keep the directory name `/opt/chitrapothi`, because Compose names the volume after it. Never run `docker compose down -v`, which deletes the volume.

## Run locally

On one computer, skip the VPS steps:

```sh
docker compose up -d --build
curl -fsS http://127.0.0.1:3000/api/session
```

Open `http://127.0.0.1:3000` and set the password. Without `APP_ORIGIN`, the app works only at `http://127.0.0.1:3000`, and only AI apps on the same computer, such as Claude Code, can connect.

To run without Docker, use Node.js 24.9 or later in the 24.x series. Choose a private data directory outside the project:

```sh
export DATA_DIR="$HOME/.chitra"
npm ci
npm run build
npm start
```

Without overrides, the server uses `HOST=127.0.0.1`, `PORT=3000`, and `DATA_DIR=./data`. Keep `DOCKER_LOOPBACK` unset outside Compose. Screenshots without Docker need Google Chrome in /Applications on macOS, or Chromium at `/usr/bin/chromium` on Linux. To use another Chrome or Chromium binary, set `CHROME_PATH` to its executable.

## Back up a running instance

Use SQLite's backup API through the included command. Copying `chitra.sqlite` alone while the service runs can omit recent saves in the write-ahead log. The snapshot includes the password hash and private images but removes sessions, edit leases, and MCP connections. It keeps share links and comments, including the names and emails clients typed, and the SHA-256 digest of each link. Links keep working after a restore, because the snapshot holds only their digests and a link grants no owner access.

Allow space for a temporary copy in the data volume. Store backups outside the project, on encrypted storage. Run this from the Compose project directory:

```sh
umask 077
mkdir -p "$HOME/chitra-backups"
backup="$HOME/chitra-backups/$(date -u +%Y%m%dT%H%M%SZ).sqlite"
docker compose exec -T app node server/snapshot.ts backup > "$backup.part" &&
	mv "$backup.part" "$backup"
```

For a direct Node.js installation, use `node server/snapshot.ts backup` instead of the `docker compose exec` command. Set `DATA_DIR` to the same path as the running service. Keep the redirection and rename. If the command fails, discard the `.part` file.

## Restore without overwriting the current data

1. Set `backup` to the full path of a completed snapshot. Choose a new Compose project name for each restore.
2. Load the snapshot into a fresh volume. The command checks SQLite integrity and refuses to restore into a directory that contains files.

```sh
project="chitra-restore-$(date +%s)"
docker compose -p "$project" run --build --rm --no-deps -T app node server/snapshot.ts restore < "$backup"
```

3. If the restore succeeded, stop the original service and start the restored one:

```sh
docker compose stop app
docker compose -p "$project" up -d
```

On OrbStack, port 3000 can keep pointing at the stopped container. If `curl -fsS http://127.0.0.1:3000/api/session` returns an empty reply, quit and reopen OrbStack, then run `docker compose -p "$project" up -d` again.

4. Sign in with the password you used at backup time. Open a saved design and check its images. If setup appears, stop the service and check the project name and volume before entering a new password.
5. To keep the restored service, use `docker compose -p "$project"` for future commands, including backups. Record the project name. To roll back, stop the restored service with `docker compose -p "$project" down` and run `docker compose start app`.

For Node.js, restore to a new directory before stopping the running process:

```sh
export DATA_DIR="$HOME/.chitra-restored-$(date +%s)"
node server/snapshot.ts restore < "$backup"
```

After the restore succeeds, stop the old process. Run `npm start` with the new `DATA_DIR`. Keep the old directory until you verify your files.

## Schedule daily backups on the VPS

Create a private backup directory, then add a cron job for the user that runs Docker:

```sh
sudo install -d -m 0700 -o "$USER" -g "$USER" /var/backups/chitrapothi
crontab -e
```

Add this line. It keeps 14 days of snapshots:

```cron
15 3 * * * cd /opt/chitrapothi && umask 077 && f=/var/backups/chitrapothi/$(date -u +\%Y\%m\%dT\%H\%M\%SZ).sqlite && docker compose exec -T app node server/snapshot.ts backup > "$f.part" && mv "$f.part" "$f"; find /var/backups/chitrapothi -name '*.sqlite*' -mtime +14 -delete
```

A backup on the same VPS does not survive losing the VPS. Copy snapshots elsewhere too, for example with `rclone` to an encrypted bucket or by pulling them to your computer with `rsync`. Snapshots contain the password hash and every design.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `{"error":"Host not allowed."}` | `APP_ORIGIN` does not match the hostname, or the proxy rewrote `Host`. Fix `.env` and run `docker compose up -d`. In the tunnel, leave **HTTP Host Header** empty. |
| Build fails with `Cannot find module '../<folder>/...'` | The folder is missing from the allowlist in `.dockerignore`. Add it there and copy it in the `Dockerfile` if the server reads it at runtime. The old container keeps serving until a build succeeds. |
| Port 3000 is already in use on the VPS | Map another loopback port in a `compose.override.yaml` that stays on the server, with `ports: !override ["127.0.0.1:3010:3000"]`, and point the proxy at it. For the SSH tunnel, forward a port the app accepts to it, such as `-L 127.0.0.1:4173:127.0.0.1:3010`, and open `http://127.0.0.1:4173`. |
| `{"error":"Origin not allowed."}` | The proxy removed or changed `Origin`, or the browser is using a different hostname than `APP_ORIGIN`. |
| Public URL says **Set the password on localhost** | This is expected before step 4. Set the password through the SSH tunnel. |
| Cloudflare error 502 or 1033 | The container or cloudflared is not running. Check `docker compose ps`, `docker compose logs app`, and `systemctl status cloudflared`. |
| AI app stays on **Needs authentication**, or gets a challenge page | Check step 6. The issuer must be the HTTPS origin, and Cloudflare must not challenge `/mcp`, `/oauth/*`, or `/.well-known/*`. Look in Cloudflare Security → Events. |
| Screenshots or exports fail | Chromium needs memory. Use at least 2 GB of RAM and check `docker compose logs app`. |
| Signed out after moving to HTTPS | Sessions created over `http://127.0.0.1` don't carry over to the HTTPS hostname. Sign in again. |
