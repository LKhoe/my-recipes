# CLAUDE.md

Workspace rules (branching, `DOCKER_CONTEXT`, env files, security, local-infra): `../CLAUDE.md`.
Product spec: `SPEC.md`; choices where the spec was silent: `DECISIONS.md` (newest last);
Pi deployment: `DEPLOY.md`; overview: `README.md`.

## Commands

```bash
npm run dev                # http://localhost:3000 (host port on the Pi is 3001)
npm run check              # fresh route types + typecheck + lint + test. Three test files are
                           # integration tests that write to DATABASE_URL (unset = the fallback in
                           # lib/db/index.ts): local Postgres must be up; never point it at the Pi
npm run db:generate        # after editing lib/db/schema.ts — commit the migration
npm run db:check           # fails if schema.ts has changes without a migration (also runs in the Docker build)
npm run db:migrate         # applies migrations using .env.local
npm run db:seed            # fixed category list
npm run scripts:bundle     # esbuild bundles of the in-container scripts (Dockerfile runs it)
npm run db:invite          # first invite code (only before any user exists)
npm run photos:upload      # push local photos to the S3 bucket
./deploy.sh                # deploy to the Pi
```

## Architecture

- No Redis, no volumes, no i18n.
- `app/(app)/`, `app/(auth)/` — pages; `app/api/` — `recipes`, `import-batches`, `meal-plan`,
  `shopping-list`, `playlists`, `kitchen`, `youtube`, `uploads`, `invite`, `backup`, `alexa`, `health`.
- Every API handler is `export const METHOD = route({ auth, body, bodyError }, handler)`
  (`lib/api/route.ts`: session/token check, JSON body → 400, one error map; throw `HttpError` for
  other answers). `lib/api/route-guard.test.ts` fails on any other export (allowlist: `alexa/skill`,
  `auth/[...all]`). Recipe-scoped actions call `requireRecipe(user, id, level)`
  (`lib/services/recipe-access.ts`) first: 404 for a missing/deleted recipe, 403 for `authorOnly`.
- `lib/services/` — domain logic per area (recipe import/parsing, ingredients, shopping list,
  substitutions, storage/images, LLM, backup, Alexa auth). Pure parsers have `*.test.ts` beside them.
- `lib/alexa/` — Alexa skill (`skill.ts`, `speech.ts`, `apl.ts`, `timers.ts`, `verify.ts`);
  interaction models in `skill-package/`.
- `lib/auth.ts` — sign-up is invite-only: `POST /api/invite` sets a short-lived
  `pending_invite_code` cookie and the `user.create.before` hook is the real gate (see DECISIONS.md).
- Photos live in the private S3 bucket `my-recipes`; `/api/uploads/...` streams them. The photo
  store (`lib/services/photo-store.ts`) owns them: limits, bucket keys, visibility read from the key
  (recipe photos public, cook photos need a signed-in user), files + rows, serving. Routes only call
  it; `storage.ts` is its S3 adapter (in-memory one for tests). The bucket is never exposed.
- LLM calls go through local-infra's gateway (`lib/services/llm.ts`, tiers in `lib/llm-tiers.ts`),
  never straight to a provider; handle `429`.
- Container start runs `docker-entrypoint.sh`: wait for Postgres → migrate → seed → start.

## Gotchas

- Keep `DATABASE_URL`, `S3_*`, `NEXT_PUBLIC_APP_URL` and `BETTER_AUTH_URL` in `.env.local`.
- S3 is Garage: path-style requests, region `garage`.
- The runtime image has no `npm ci`: Next's standalone output carries the server's dependencies,
  `node_modules/@img` is copied from the builder for sharp's libvips (the standalone trace misses
  the dlopen'd `.so`), and `scripts/migrate.mjs`, `seed.mjs` and `create-invite.mjs` are esbuild
  bundles (`npm run scripts:bundle` → `dist-scripts/` → `/app/scripts`). A new script that runs
  inside the container must be added to `scripts/bundle.mjs`; a new dependency needs no Dockerfile
  change unless it has a native binary that tracing misses (then check `require()` in the built
  image). Never a bare `npm install <pkg>` in the Dockerfile.
- The container runs read-only (`docker-compose.yml`): only the tmpfs mounts `/tmp` and
  `/app/.next/cache` are writable. Anything new that writes to disk at runtime has to use them (or S3).
- **`localinfra.json`** lists the app's integrations (sign-in, Alexa skill, outside APIs) for local-infra's
  Container Health page; the Dockerfile copies it next to `package.json`. Update it when the app gains or
  drops one. Format and rules: `../local-infra/localinfra-health/src/manifest.mjs`.
