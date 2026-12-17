# Inngest Dev Server

Runs the [Inngest Dev Server](https://www.inngest.com/docs/dev-server) locally: a dashboard of every function run, step and event the backend produces.

## Run

```bash
# 1. Start the Dev Server (this folder)
docker compose up -d

# 2. Start the backend (in ../backend)
pnpm start:dev
```

Open the dashboard at **http://localhost:8288**. The Dev Server finds the backend at `http://host.docker.internal:3000/api/inngest`, and the **Apps** tab shows `makbots` as connected within a few seconds.

Stop it with `docker compose down`.

## Try it

- **Dashboard:** go to **Functions**, then **hello-world**, then **Invoke**, with `{"data": {"email": "you@example.com"}}`. The run appears under **Runs**.
- **From the command line:**

  ```bash
  curl -X POST localhost:8288/e/dev -H 'content-type: application/json' \
    -d '{"name":"test/hello.world","data":{"email":"you@example.com"}}'
  ```

## How it fits together

| Piece | Where |
|---|---|
| Inngest client (`id: makbots`) | `backend/src/inngest/client.ts` |
| Functions (add new ones to the list in `index.ts`) | `backend/src/inngest/functions/`, `backend/src/inngest/index.ts` |
| Endpoint the Dev Server calls | `backend/src/main.ts`, at `/api/inngest` |
| Local mode | `INNGEST_DEV=1` in `backend/.env` |

`INNGEST_DEV=1` makes the backend send events to this Dev Server instead of Inngest Cloud. In production, remove it and set `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` from the Inngest dashboard. `INNGEST_SERVE_ORIGIN` (a var in `api-worker/wrangler.jsonc`) is the API's public address, which a sync registers. `pnpm run deploy` in `api-worker` syncs after deploying, once the API's `/version` is the version just deployed, so new functions are registered; `pnpm inngest:sync` there syncs on its own.

If the backend runs on a port other than 3000, change the `-u` URL in `docker-compose.yml`.
