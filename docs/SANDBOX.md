# Isolated local sandbox

Use a **git worktree** so you can run CafeBoost in a separate folder and branch without touching your main working tree. Local Supabase (Docker) is **shared** between the main repo and the sandbox so you do not run two stacks on the same ports.

## Quick setup (Windows)

From the main repo root:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/sandbox-setup.ps1
```

This will:

1. Create `../cafeboost-sandbox` as a worktree on branch `sandbox/local-dev`
2. Run `npm install` in the sandbox
3. Write `.env.local` from `npx supabase status` (requires local Supabase already running)

Then open the sandbox folder in Cursor and start the app:

```powershell
cd ..\cafeboost-sandbox
npm run dev
```

- App: http://127.0.0.1:8080  
- Supabase Studio: http://127.0.0.1:54323  

## Prerequisites

- Docker Desktop running
- Local Supabase started once from the **main** repo:

  ```bash
  npx supabase start
  ```

## What is isolated vs shared

| Isolated (sandbox) | Shared |
|--------------------|--------|
| Git branch & commits | Local Postgres / Auth / Storage (port 54321) |
| `node_modules` | Supabase Docker volumes |
| `.env.local` | Edge functions runtime (unless you run `functions serve` separately) |

Payments and webhooks for **staging/production** are unchanged; the sandbox targets **local** API only.

## Dev Container (optional)

For a Linux-isolated toolchain (Node 20 + Docker-in-Docker):

1. Open the sandbox (or main) folder in Cursor/VS Code  
2. **Dev Containers: Reopen in Container** (`.devcontainer/devcontainer.json`)  
3. Inside the container: `npx supabase start` then `npm run dev`

## Cursor agent clone

If Cursor created a sibling clone (e.g. `cursorfs-clone`), point the agent at that path with the same `.env.local` pattern as above, or run `sandbox-setup.ps1` with `-SandboxPath` set to the clone directory.

## Tear down

Remove the worktree when finished:

```bash
git worktree remove ../cafeboost-sandbox
git branch -d sandbox/local-dev
```

Do **not** run `supabase stop` unless you want to stop Docker for all worktrees.
