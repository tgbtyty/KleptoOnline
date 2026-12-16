# 🐾 Klepto Kitties — web edition

A browser version of the Klepto Kitties card game for 2–8 players, with online rooms, bots, animations and English/Chinese text.

```
Klepto/
├── app/        the game (Vite + React + TypeScript): engine, cards, UI, translations
├── server/     tiny relay server: rooms + message forwarding, also serves the built game
├── deploy/     DigitalOcean droplet guide, systemd unit, Caddyfile, Docker option
└── docs/
    ├── RULINGS.md          every rules decision (please review!)
    └── DESIGNER_GUIDE.md   how to change cards, add cards, add languages, test balance
```

## Run it locally

You need Node.js 20+.

```bash
# terminal 1 — relay server (rooms)
cd server && npm install && npm start          # http://localhost:8080

# terminal 2 — the game with hot reload
cd app && npm install && npm run dev           # open http://localhost:5173
```

To test multiplayer on one computer, open two browser **tabs**. Each tab is its own player. Create a room in one tab and join with the room code in the other.

**Solo vs bots** works without the server: open the game and click *Play solo*.

## How multiplayer works

- The **host's browser runs the game**. It holds the full game state, applies everyone's moves and runs the bots.
- Other players send their moves to the host and receive back only what they're allowed to see. Victory cards stay hidden.
- The **relay server** (`server/`) only creates rooms and forwards messages. It knows nothing about the rules.
- A player who refreshes or drops out can rejoin the same seat from the same tab. If the host refreshes, the game resumes from the copy saved in their browser. The host can let a bot play for a disconnected player.

## Useful commands (in `app/`)

| Command | What it does |
|---|---|
| `npm run dev` | Start the game with hot reload |
| `npm test` | Rules tests + 60 full simulated games |
| `npm run typecheck` | TypeScript check |
| `npm run simulate -- 500 4` | Balance report from 500 four-player bot games |
| `npm run i18n:check` | List missing or mismatched translations |
| `npm run build` | Production build into `app/dist/` |

## Deploying

See [deploy/README.md](deploy/README.md) for a step-by-step DigitalOcean guide, including HTTPS with Caddy and an optional Docker setup.

## Changing the game

See [docs/DESIGNER_GUIDE.md](docs/DESIGNER_GUIDE.md). In short:

- Cards are **data**, in `app/src/cards/definitions/`.
- Card text lives in `app/src/cards/locales/en.json` and `zh.json`.
- Interface text lives in `app/src/i18n/locales/`.
