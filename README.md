# Slack Bot (TypeScript, Slack Bolt)

Minimal Slack bot using TypeScript and Slack Bolt. Defaults to Socket Mode (no public URL), with optional Events API (HTTP) support.

## Features
- Boom Game module (isolated):
  - Detect single-emoji messages in `#capetown` between 12:00:00–12:10:00
  - One fixed 10-minute window per day, 12:00:00–12:10:00 local, shared by every emoji: it opens at noon whether or not anyone posts, and every unique entrant inside it is counted. A message counts on its own timestamp alone — not on when Slack delivered it, and not on who posted first
  - One entry per player per emoji: accepted entries get a :white_check_mark: reaction to confirm they are in the tally
  - When the window closes, the `n` entrants each draw a unique random amount between 1 and `n` (3 people sending :boom: split 3/2/1 in random order; 9 people sending :hadeda-boom: split 9…1)
  - Middle medals: in each game the three players in the middle of the posting order each get a bonus entry in the draw. With an even player count the centre two always get one and the third goes at random to the post just before or after them; with three or fewer players everyone gets one. A medallist is listed twice, keeps their better draw, and the `n` players are then scored `n`…1 as usual. Medallists get a :sports_medal: reaction and a :sports_medal: marker in the results. Posting first or last earns nothing extra
  - Draw audit: a thread reply under each daily results post explains the draw and lists, per game, every player's post time, medal, tickets drawn, the ticket kept and the points it earned
  - Post the daily results + week-to-date leaderboard (every player with points this week, no cap) once every game for the day has settled; :first_place_medal: / :second_place_medal: / :third_place_medal: go to the three biggest point earners
  - Crown weekly winner(s) once Friday’s games have settled; leaderboard resets weekly (Mon)
  - The bot adds a :clown_face: reaction (and ignores the message entirely) if a boom emoji is posted outside the 12:00–12:10 window, after the day’s points are assigned, or as a repeat by a player who already entered that game
  - A required game nobody entered settles empty when the window shuts, rendering as `— no entries`, so the day's results (and a Friday crown) never stall on a game nobody played
  - The crown is recorded only after its message posts, so a failed post is retried rather than leaving a king nobody was told about
  - On a weekend or public holiday the "Boom isn't played today" notice is posted once per date, not once per poster
- Chat (mentions):
  - AI-powered chat replies when a user mentions the bot (except "leaderboard", handled by Boom).
  - History is in-memory only, keyed by channel, and pruned by configurable caps. Replies honor `DEFAULT_REPLY_MODE` (thread or channel).
  - Configure via CHAT_* env vars; optional `CHAT_CONFIG` file for default `systemPrompt`, `temperature`, and `maxTokens`.
  - Admin-only update of the default prompt from Slack: `@bot chat update default prompt <new system prompt>`.
  - Admin-only context commands: `@bot clear chat` (clears current channel context) and `@bot clear chat all` (clears all channel contexts). Replies are sent as ephemeral confirmations.
  - Rate limits: 1 request per user per minute, 20 requests per channel per minute
- Socket Mode by default; optional Events API
- Incoming event logging to aid development
- Channel allowlist and dedupe middleware in place
- Feature toggles via `FEATURES` env (default: `boom,chat`)

## Setup
1. Create a Slack app and bot user. See `docs/SETUP.md`.
2. Copy `.env.example` to `.env` and fill values.
3. Install deps and run locally:
   ```bash
   npm install
   # Dev (hot reload) using tsx (stable on Node 22/24)
   npm run dev

   # If dev has issues, run the compiled app:
   npm run build && npm start
   ```

## Environment
- Socket Mode (default): requires `SLACK_APP_TOKEN` and `SLACK_BOT_TOKEN`.
- Events API: requires `SLACK_SIGNING_SECRET` and `SLACK_BOT_TOKEN` (and a public HTTPS URL).

See `docs/CONFIG.md` for more details.

## Scripts
- `npm run dev` — run with tsx (watch mode)
- `npm run dev:run` — run once with tsx
- `npm run build` — compile TypeScript to `dist/`
- `npm start` — run compiled app from `dist/`
 - `npm run serve` — production runner (builds if needed, then starts)

## Slack Configuration
- Bot Token Scopes:
  - `chat:write`
  - `app_mentions:read`
  - `channels:history` (public channels) and optionally `groups:history` (private channels)
  - `reactions:write` (to add reactions for wins and clowning)
- Event Subscriptions → Subscribe to bot events:
  - `app_mention` (for chat)
  - `message.channels` (public channel messages)
  - `message.groups` (private channels, if used)
- Reinstall the app after adding scopes/events, then invite it to your channels.

## Config
- Set in `.env`:
  - `TIMEZONE=Africa/Johannesburg`
  - `ALLOWED_CHANNELS=C0919MX7KJS` (your `#capetown` channel ID)
  - Optionally `HOLIDAYS=YYYY-MM-DD,YYYY-MM-DD` to add extra dates
  - Optionally `BOOM_SCORING=random` (`legacy` restores the 3-2-1 podium; takes effect at the next restart)
  - Random mode only: `BOOM_ENTRY_WINDOW_MS=600000` (how long the window stays open from 12:00:00 local; points are assigned 5s after it shuts)
  - Legacy mode only: `BOOM_ANNOUNCE_GRACE_MS=15000` (delay between a full podium and the announcement)
  - Chat fallback is configurable via `CHAT_*` variables. See docs/CONFIG.md.

## Holidays
- Seeded SA public holidays for 2025 at `data/holidays/za-2025.json`.
- To adjust or add another year, place a JSON file at `data/holidays/za-<year>.json` containing an array of `YYYY-MM-DD` dates.

## Storage
- Uses a simple JSON file at `data/store.json` for wins, counts, daily announcements, and weekly crowns. No native modules required.

## Private Channels
- If you later want to react to private-channel messages, add the `groups:history` scope and subscribe to the `message.groups` bot event in your Slack app settings, then reinstall the app.

## Production: Auto‑start and Keep Alive

You can run the bot on server boot and keep it alive using either systemd (recommended) or PM2. The app reads `.env` from the repo root via `dotenv`, so ensure it exists and is correct.

### Option 1: systemd (recommended)

1) Edit `systemd/slack-bot.service` if needed:
   - Set `User`/`Group` to a non‑root service account (recommended).
   - Set `WorkingDirectory` and the `ExecStart` path to your deployed repo path.

2) Install and enable:
```bash
sudo cp systemd/slack-bot.service /etc/systemd/system/slack-bot.service
sudo systemctl daemon-reload
sudo systemctl enable --now slack-bot
```

3) Logs and management:
```bash
sudo systemctl status slack-bot
sudo journalctl -u slack-bot -f
sudo systemctl restart slack-bot
```

Notes:
- The unit runs `scripts/run-prod.sh`, which builds if needed and then launches the compiled app. Remove the install/build steps if your deployment pipeline already builds artifacts.
- To update: pull changes, then `sudo systemctl restart slack-bot`.

### Option 2: PM2

If you prefer PM2:
```bash
npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup  # follow the printed command to enable on boot
```

Logs and management:
```bash
pm2 logs slack-bot-ts
pm2 restart slack-bot-ts
pm2 status
```

### Option 3: Docker

The `Dockerfile` builds the image: TypeScript compiled and the tests and typecheck run in a build stage, then a `node:lts-slim` runtime that runs as the `node` user (uid 1000) in `Africa/Johannesburg` time. `.github/workflows/image.yml` tests and builds it on every PR and pushes `ghcr.io/lekkertech/bender:sha-<commit>` on a push to `master` or `deploy-test/**` and on the weekly refresh (below).

State stays outside the image. Mount `.env` read-only at `/app/.env` and a writable `data/` (owned by uid 1000) at `/app/data`; the mounted `data/` replaces the image's, so it must hold `holidays/` and `chat-config.json` too.

```bash
docker run -d --name slack-bot --restart unless-stopped --init --stop-signal SIGINT \
  -v /srv/slack-bot/app.env:/app/.env:ro -v /srv/slack-bot/data:/app/data \
  ghcr.io/lekkertech/bender:sha-<commit>
```

`--init` matters: node as PID 1 ignores SIGINT, so without it `docker stop` waits out its timeout and kills the bot (21 s against 1 s, measured). Only one copy may run per Slack app, because each copy keeps its own `data/store.json`. Stop the old process before starting the container. With an invalid token the process logs `invalid_auth` and exits 1.

#### Weekly refresh on the OmniVerify host

On the OmniVerify Docker host the bot is the `slack-bot` service of OmniVerify's compose file (the OmniVerify backend repo, `docs/specs/containers.md`). `image.yml` also rebuilds it any night the running image has a pending Debian security update: at 21:40 UTC (`cron: '40 21 * * *'`) the `security-check` job runs `/usr/local/sbin/omniverify-security-pending SLACK_BOT_IMAGE` on the host, and only when it counts one or more does the image rebuild with fresh Debian packages and stage, without `npm update` (`UPDATE_DEPS` is true only for Saturday and `deploy-test/refresh`). `image.yml` rebuilds it every Saturday at 10:53 UTC (`cron: '53 10 * * 6'`, after OmniVerify's 10:23 and ProFlight's 10:41), or on a push to `deploy-test/refresh`:

- The build stage runs `npm update` within the ranges in `package.json` instead of `npm ci` (`UPDATE_DEPS=true`), with `--pull --no-cache`; the typecheck and tests run on the updated packages, and the runtime stage installs from the lock the build stage wrote. The tag is `sha-<commit>-r<run>`.
- The `stage` job installs `scripts/deploy-container.sh` as `/srv/slack-bot/deploy.sh` on the OmniVerify Docker host in the `FORGE_SERVER` secret (SSH as `forge` on 1979 with `SSH_PRIVATE_KEY`; a push to `deploy-test/refresh` uses `DEPLOY_TEST_HOST` and `DEPLOY_TEST_SSH_KEY` instead) and runs `omniverify-stage-refresh slack-bot <image>` there, which pulls the image and writes `/srv/omniverify/refresh-slack-bot.pending`. The host's `omniverify-refresh.timer` deploys it at 01:45 SAST, after OmniVerify and ProFlight.
- `deploy-container.sh <image>`: under OmniVerify's `deploy.lock`, sets `SLACK_BOT_IMAGE` in `/srv/omniverify/compose.env`. A running bot is recreated and must still be running with no restart 20 s later, or the previous image comes back. A bot that is not running (the new host before the switch) only gets the new image name. Older bender images are removed, keeping this and the previous one.
- The schedule fires only from `master`. Since the OmniVerify switch (2026-12-13) the bot runs on that host and the Saturday refresh stages there.
