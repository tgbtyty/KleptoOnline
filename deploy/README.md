# Putting Klepto Kitties online

This guide takes you from a **brand-new DigitalOcean droplet** to a working game
at `https://your-domain`, step by step. You don't need to be a server expert -
copy the commands one block at a time and paste them into the droplet's terminal.

## How it fits together

```
 players' browsers ──HTTPS──▶  Caddy (port 443)  ──▶  Klepto server (port 8080)
                               - gets the HTTPS          - serves the game files (app/dist)
                                 certificate for you     - runs the rooms + relays messages (/ws)
```

* **app/**: the game itself (the website). It gets "built" into `app/dist`.
* **server/**: a small Node.js program that serves `app/dist` and runs the multiplayer
  rooms. All the game rules run in the host player's browser; the server just passes
  messages along.
* **Caddy**: a web server in front that takes care of HTTPS automatically.

---

## What you need

* A DigitalOcean droplet running **Ubuntu 24.04** (the cheapest one, 1 GB RAM, is fine).
* (Recommended) A domain name, e.g. `kitties.example.com`. In your domain provider's
  DNS settings, add an **A record** pointing at the droplet's IP address. It can take a
  few minutes to take effect. No domain? See [Running without a domain](#running-without-a-domain).
* The project code, either in a git repository (GitHub etc.) or on your computer.

In the commands below, replace:
* `YOUR_DROPLET_IP` with the droplet's IP (shown in the DigitalOcean dashboard)
* `kitties.example.com` with your domain

---

## 1. Log in to the droplet

From your computer's terminal (PowerShell on Windows works fine):

```bash
ssh root@YOUR_DROPLET_IP
```

(Or use the **Console** button in the DigitalOcean dashboard.)

## 2. Install updates, Node.js 20 and git

```bash
apt update && apt upgrade -y
apt install -y curl git ca-certificates
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs
node -v     # should print v20.something
```

## 3. Turn on the firewall

Only allow SSH (so you can still log in) and web traffic:

```bash
ufw allow OpenSSH
ufw allow 80
ufw allow 443
ufw --force enable
ufw status
```

## 4. Create a user for the game and get the code

The game runs as its own user called `klepto` (safer than running as root).

```bash
adduser --system --group --home /home/klepto --shell /bin/bash klepto
mkdir -p /opt/klepto
chown klepto:klepto /opt/klepto
```

**Option A - from git** (replace the URL with your repo):

```bash
sudo -u klepto git clone https://github.com/YOU/klepto.git /opt/klepto
```

For a private repo, the easiest route is a GitHub "personal access token" used as the
password, or a deploy key.

**Option B - copy from your computer** (run this on *your computer*, from the folder that
contains `app/`, `server/` and `deploy/`):

```bash
scp -r app server deploy root@YOUR_DROPLET_IP:/opt/klepto/
```

Then, back on the droplet, fix ownership and remove any copied `node_modules`
(they're built for Windows/Mac and must be reinstalled):

```bash
rm -rf /opt/klepto/app/node_modules /opt/klepto/server/node_modules
chown -R klepto:klepto /opt/klepto
```

## 5. Build the game and install the server

```bash
cd /opt/klepto
sudo -u klepto -H bash -c "cd app && npm ci && npm run build"
sudo -u klepto -H bash -c "cd server && npm ci --omit=dev"
```

When it finishes, `/opt/klepto/app/dist/index.html` should exist.

## 6. Run the server as a service (auto-starts, restarts if it crashes)

```bash
cp /opt/klepto/deploy/klepto.service /etc/systemd/system/klepto.service
systemctl daemon-reload
systemctl enable --now klepto
systemctl status klepto --no-pager
curl http://localhost:8080/health
```

The last line should print something like `{"ok":true,"rooms":0,"peers":0}`.

## 7. Install Caddy for HTTPS

```bash
apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
apt update && apt install -y caddy
```

Put our config in place and set your domain:

```bash
cp /opt/klepto/deploy/Caddyfile /etc/caddy/Caddyfile
nano /etc/caddy/Caddyfile        # change kitties.example.com to your domain, save with Ctrl+O, Enter, Ctrl+X
systemctl reload caddy
```

Open `https://kitties.example.com` in your browser. The first visit can take a few
seconds while Caddy fetches the certificate. Done!

---

## Updating the game (redeploying)

After you've changed the code:

* **Using git:** push your changes, then on the droplet:

  ```bash
  cd /opt/klepto && sudo ./deploy/deploy.sh
  ```

  This pulls the latest code, rebuilds the app, reinstalls server packages and restarts
  the service. It's safe to run any time.

* **Copying files:** copy the changed `app/`, `server/` folders over again (step 4, option B,
  including the `rm -rf .../node_modules` and `chown` lines), then run the same `deploy.sh` command.

If `deploy.sh` says "Permission denied", run `chmod +x /opt/klepto/deploy/deploy.sh` once.

Note: restarting the server closes all open rooms, so update when nobody's mid-game.

## Looking at logs

```bash
journalctl -u klepto -f            # live server log (Ctrl+C to stop watching)
journalctl -u klepto -n 100        # the last 100 lines
journalctl -u caddy -n 50          # Caddy / HTTPS problems
systemctl status klepto            # is it running?
```

Handy controls: `systemctl restart klepto`, `systemctl stop klepto`, `systemctl start klepto`.

## Running without a domain

You can play using just the droplet's IP address. It works, but it's plain **http** with
no encryption (browsers will say "Not secure"), so don't reuse real passwords for rooms.

Edit `/etc/caddy/Caddyfile`: delete (or put `#` in front of) the `kitties.example.com { ... }`
block and un-comment the `:80 { ... }` block. Then:

```bash
systemctl reload caddy
```

Visit `http://YOUR_DROPLET_IP`. When you later get a domain, switch the Caddyfile back
and reload Caddy - HTTPS will turn on by itself.

(Without Caddy at all, you could also `ufw allow 8080` and visit `http://YOUR_DROPLET_IP:8080`.)

## Alternative: Docker

If you prefer Docker, from the project root:

```bash
docker compose -f deploy/docker-compose.yml up -d --build
```

This builds the app and runs the server on port 8080 (bound to localhost so Caddy can
sit in front of it, exactly like above). To update: `git pull` then run the same command again.
Don't run both the systemd service and Docker at once - they'd fight over port 8080.

## Troubleshooting

| Problem | Try |
| --- | --- |
| Page says "App not built yet" | Step 5 didn't finish - re-run it and check for errors. |
| `curl localhost:8080/health` fails | `journalctl -u klepto -n 50` to see why the server stopped. |
| HTTPS doesn't work | Is the domain's A record pointing at the droplet? `dig +short kitties.example.com`. Are ports 80/443 open (`ufw status`)? Check `journalctl -u caddy -n 50`. |
| Players can't connect to rooms | The page must reach `/ws` on the same address. Check the browser dev tools Console/Network tab. |
| `npm ci` runs out of memory on a 512 MB droplet | Add swap: `fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile`. |

## Server settings

Set in `/etc/systemd/system/klepto.service` (then `systemctl daemon-reload && systemctl restart klepto`):

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | Port the server listens on (Caddy forwards to it). |
| `STATIC_DIR` | `../app/dist` | Folder with the built game. |
| `HOST_GRACE_SECONDS` | `120` | How long a room waits for a host who lost connection. |
