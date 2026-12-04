# My Recipes

A private recipe-management app for a small circle of family/friends. See `SPEC.md` for the full
product spec and `DECISIONS.md` for choices made where the spec was silent. Deployment to the
Raspberry Pi is in `DEPLOY.md`.

## Screenshots

Made-up recipes and members, no photos uploaded (a recipe without one shows the chef's hat).

**Receitas** — the circle's recipes, searchable by title, ingredient, category and tag:

![Receitas](docs/screenshots/recipes.jpg)

**A recipe** — ratings, servings scaling, ingredient groups and swaps, the steps with the circle's
"pulo do gato" tips, cooking mode and "send to the kitchen" (the Echo Show):

![Receita](docs/screenshots/recipe.jpg)

**Planejamento** — the week's meals for the whole circle, which feed the shopping list:

![Planejamento](docs/screenshots/plan.jpg)

## Local development

Postgres and photo storage (S3, Garage) come from [local-infra](../local-infra) — the same shared
stack that runs on the Pi — running on Docker Desktop.

```bash
# 1. local-infra on Docker Desktop (from ../local-infra; see its README section 7)
BACKUP_DIR=./backups-local S3_DATA_DIR=./s3-local DOCKER_CONTEXT=desktop-linux docker compose up -d --build
DOCKER_CONTEXT=desktop-linux scripts/new-project.sh my_recipes --no-redis --s3   # prints DATABASE_URL + S3_*

# 2. this repo
cp .env.example .env.local   # dev values: localhost instead of localinfra-postgres / localinfra-s3
                             # (S3_ENDPOINT=http://localhost:3900),
                             # NEXT_PUBLIC_APP_URL / BETTER_AUTH_URL = http://localhost:3000
npm install
npm run db:migrate
npm run db:seed              # seeds the fixed category list
npm run db:invite            # bootstrap the first invite code (only needed once, before any user exists)
npm run dev
```

`DOCKER_CONTEXT=desktop-linux` matters: if your active Docker context is `umbrel`, a bare
`docker compose` runs **on the Pi**.

`.env` holds the Pi deploy values (compose reads it) and `.env.local` the local ones. Next.js and
the `npm run db:*` scripts read `.env.local` on top of `.env`, so `.env.local` wins wherever both
define a key — keep `DATABASE_URL`, `S3_*`, `NEXT_PUBLIC_APP_URL` and `BETTER_AUTH_URL` in it.

Open http://localhost:3000/signup, enter the printed invite code and continue with Google to create the
first account (Google OAuth must be configured, below).
Every account after that can be invited by an existing member from **Settings → Invite someone**.

### Google OAuth

Set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` to enable "Entrar com Google" (authorized
redirect URI: `<BETTER_AUTH_URL>/api/auth/callback/google`). Google is the only sign-in method, so this is required.

## Environment variables

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | written by local-infra's `provision-app.sh my_recipes . --no-redis --s3` |
| `POSTGRES_HOST` / `POSTGRES_PORT` | docker | `localinfra-postgres` / `5432` — the entrypoint waits for it |
| `S3_ENDPOINT` / `S3_REGION` / `S3_BUCKET` | yes | photo bucket, written by `provision-app.sh ... --s3` |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | yes | that bucket's key (read/write on it only) |
| `BETTER_AUTH_SECRET` | yes | `openssl rand -base64 32` |
| `BETTER_AUTH_URL` | yes | Base URL of the app (public URL on the Pi) |
| `NEXT_PUBLIC_APP_URL` | yes | Public base URL — also a Docker **build** arg, rebuild after changing it |
| `PORT` | no | Host port on the Pi, default `3001` (yarg owns `3000`); published on `127.0.0.1` only, so no LAN access: use the tunnel or an SSH port forward |
| `TZ` | no | Server timezone, default `America/Sao_Paulo` — decides "today" for the meal plan |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | yes | Google sign-in, the only way in |
| `LLM_BASE_URL` / `LLM_API_KEY` | no (Phase 1+) | LLM import fallback, through local-infra's LLM gateway (`provision-app.sh ... --llm`) |
| `YOUTUBE_API_KEY` | no (Phase 1+) | YouTube description fetch and playlist listing (playlist import needs it); transcripts need no key |
| `ALEXA_API_TOKEN` | no (Phase 4+) | Shared-secret bearer token for `/api/alexa/shopping-list` |
| `ALEXA_SKILL_ID` | no | The Alexa skill's id; `/api/alexa/skill` refuses requests without it (see "Alexa skill") |

## Scripts

- `npm run dev` / `build` / `start`
- `npm run lint` / `typecheck` / `test`
- `npm run db:generate` / `db:migrate` / `db:studio` / `db:seed` / `db:invite`
- `npm run photos:upload -- <folder> [--dry-run]` — copy photos from a folder into the bucket
- `./deploy.sh` — build on the Mac, load into the Pi and restart (see `DEPLOY.md`)

## Deployment

Runs on the Raspberry Pi (umbrelOS) next to yarg-aggregator, on local-infra's shared Postgres and
S3 (Garage), deployed from the Mac through the `umbrel` Docker context, following local-infra's
standard app deploy (`../local-infra/DEPLOYING-APPS.md`). Specifics: **`DEPLOY.md`**.

```bash
./deploy.sh              # build here (linux/arm64), load it into the Pi, restart, wait for healthy
./deploy.sh --release    # first bump the version, commit and push
./deploy.sh --rollback   # restart the build that was live before the last deploy
```

The container entrypoint (`docker-entrypoint.sh`) waits for Postgres, runs pending Drizzle
migrations, and re-runs the (idempotent) category seed on every start. Health check:
`GET /api/health`.

## Backup & restore

**Settings → Download backup** (or `GET /api/backup`) streams a `my-recipes-backup-YYYY-MM-DD.tar.gz`
containing `db.dump` (a `pg_dump -Fc` custom-format dump) and every photo in the bucket under
`uploads/`.

**What the dump leaves out.** Any circle member can download it, so the *data* of the three Better
Auth tables that hold credentials is excluded (`pg_dump --exclude-table-data`): `session` (live
session tokens), `account` (password hashes, Google access/refresh/id tokens) and `verification`
(one-time tokens). Their table definitions stay, so a restore works. Everything else is in there
(recipes, notes, ratings, member names and emails, invite codes), so still keep archives out of
public folders. After a restore nobody is signed in; each member signs in with Google again and
Better Auth re-creates their `account` row by linking it to the existing user with the same email.
`pg_dump` gets its connection through `PG*` environment variables, not argv, so the password isn't
visible in the process list.

**Requires `pg_dump` on the app host with a major version >= the Postgres server's** (17, on
local-infra) — an older client refuses to dump and the route returns a 500. The Docker image
installs `postgresql17-client` (`PG_MAJOR` build arg) for exactly this reason; for local dev
outside Docker, make sure whatever `pg_dump` is on your `PATH` is v17+.

**Unattended backups don't use this route** (it needs a logged-in session). On the Pi, local-infra
dumps the `my_recipes` database to the external drive every night; the photos live in the
`my-recipes` bucket on the same RAID 1 drive and aren't backed up separately (see `DEPLOY.md`).

To restore:

```bash
tar xzf my-recipes-backup-2026-01-01.tar.gz
pg_restore -h <host> -U <user> -d <target-db> db.dump   # target db must already exist and be empty
npm run photos:upload -- uploads                         # copy the photos back into the bucket
```

Then every member signs in with Google again (sessions and linked accounts are not in the archive).

Verified end-to-end during development: restored a real export into a scratch database and
confirmed all rows came back intact.

## Alexa skill (Echo Show)

"Minhas Receitas", a pt-BR custom skill (SPEC §9.2). The skill's endpoint is this app,
`POST /api/alexa/skill`, through the Cloudflare tunnel; no Lambda. The interaction model and the
manifest are in `skill-package/`.

- "Alexa, pede para minhas receitas preparar cheesecake" (or "Alexa, abre minhas receitas", then
  "preparar cheesecake") searches recipe titles by trigram similarity (the same search as the web list, accent- and case-insensitive); the start screen also has a search
  box for typing. One match starts it; several (up to ten) are listed on screen to pick by voice
  ("a segunda") or touch.
- "Silenciar" on any screen turns the voice off (it stays off until "Ativar voz"): answers then
  appear on screen.
- The ingredients come first, on screen. "O que posso usar no lugar de cream cheese?" (or a touch
  on the ingredient) asks for substitutes: the recipe's own "ou" option, else the free LLM tier.
  The web has the same thing as the ⇄ button on each ingredient, for signed-in members.
- Then step by step: "Alexa, próximo", "voltar", "repetir", "quanto vai de açúcar?". "Marcar timer"
  starts a device timer from the step's `durationMinutes`, or "marcar timer de 10 minutos". Timers
  are only created when asked.
- The skill and web cook mode share `KitchenState`, so both are on the same step, and "Alexa, abre
  minhas receitas" resumes where you left off.

Setup (once, with the Amazon account the Echo is on):

1. In the [Alexa developer console](https://developer.amazon.com/alexa/console/ask), create a skill:
   name "Minhas Receitas", locale Portuguese (BR), Custom model, "Provision your own" hosting.
2. Interaction model → JSON editor: paste `skill-package/interactionModels/custom/pt-BR.json`,
   then Build. Interfaces: turn on "Alexa Presentation Language". Permissions: turn on "Timers".
3. Endpoint: HTTPS, `https://<public URL>/api/alexa/skill`, certificate "My development endpoint
   is a sub-domain of a domain that has a wildcard certificate from a certificate authority":
   Cloudflare's edge certificate is `*.<zone>`. With the "trusted certificate authority" option
   Alexa never sends the request and the simulator only says "Não foi possível acessar a Skill
   solicitada" (`SKILL_ENDPOINT_ERROR` in the Device Log). Save, then Build the model again: the
   endpoint change only takes effect after a build.
   `skill-package/skill.json` is the same setup as a manifest, for the ASK CLI (replace
   `SEU-DOMINIO` with the public host first).
4. Copy the skill id into `ALEXA_SKILL_ID` in `.env` and redeploy (`./deploy.sh`).
5. Test tab: set "Skill testing is enabled in" to Development. The skill then works on every device
   on that account; nothing is published.
6. In the Alexa app, open the skill (Mais → Skills e jogos → Suas skills → Desenvolvedor) and
   allow Timers, or say "marcar timer" once and accept when the Echo asks.

Locally, `ALEXA_SKIP_VERIFICATION=1 npm run dev` accepts unsigned request envelopes, for curl. In
production every request must carry Amazon's signature.

## Alexa API surface (§9.1)

The skill runs in-process (`POST /api/alexa/skill`) over the kitchen session
(`lib/services/kitchen-session.ts`). Besides it, one token-authenticated JSON endpoint remains:

- `POST /api/alexa/shopping-list` — `{ "name", "quantity"?, "unit"? }`, adds to the most
  recently generated shopping list across the circle

It requires `Authorization: Bearer <ALEXA_API_TOKEN>`. There's no per-device pairing yet
(that's §9.2, future work) — every request uses the same shared secret, which is an acceptable
simplification for a private single-household app. The active-recipe, quantity and step endpoints
were removed on 2026-12-03; see `DECISIONS.md` for the reasoning.
