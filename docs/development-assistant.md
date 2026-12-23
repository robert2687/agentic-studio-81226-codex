# Studio Copilot

<!-- cspell:words Ollama qwen -->

Open a working project in the application editor and expand **Edit with AI**. Choose a model, inspect the files in **Share files** and authorize the context for each request. Command+Enter or Ctrl+Enter sends the message. **Expand chat** opens the resizable panel. **History** offers conversation search, resume, rename, delete and execution details.

## What the modes do

- **Ask** sends a read-only question. Use **Project guide** with a README and the relevant manifest. Select **Diagnose** after a failed run and include the affected saved source. Model suggestions and execution results have separate labels.
- **Edit** requests an exact replacement proposal or a new file at an explicit unused path. Review the diff before approving. The server verifies original content, captures a snapshot, applies the change, reads the saved files again and reports validator results. Use Versions to inspect or restore snapshots. Rejection invalidates the proposal.
- **Agent** invokes planning followed by coding through the model registry. It also exposes explicit test, preview, Vite and Git controls. After applying a change it offers a separate confirmation to repeat a failed Vite build or run discovered tests. The model cannot invoke a shell. Review status and diffs before staging or committing. Pull uses the existing Git service. Publishing remains in Source Control.

Up to eight selected files and 175,000 bytes of saved source enter a model request. The active selection and supported HTML component are derived from that source. Project paths, branch, status, recent messages and diagnostics provide context. Optional memory comes from reviewed project documents. Optional unstaged diffs are limited to selected files. Search examines up to 100 editable files and returns at most 40 matches. Git discovery respects ignored untracked files. Review selections for secrets even when filtering is enabled.

## Architecture and changed files

| Area | Implementation |
| --- | --- |
| Chat, modes and context | `editor/assistant.mjs`, `editor/copilot.mjs`, `settings/providers.mjs` |
| Session, routes, audit and health | `server.mjs`, `editor/routes.mjs`, `platform/audit.mjs` |
| Editor and storage | `editor/store.mjs`, `editor/executions.mjs`, `source-control/github.mjs` |
| Build and test runtime | `editor/vite-preview.mjs`, `quality/store.mjs`, `quality/worker-client.mjs`, `scripts/execution-worker.mjs` |
| User interface | `public/application-editor.js`, `src/styles/globals/studio.css` |
| Checks | `platform.test.mjs`, `copilot.test.mjs`, `scripts/check-foundation.mjs`, `scripts/check-assistant.mjs`, `scripts/check-copilot-model.mjs` |
| Packaging | `Dockerfile`, `compose.yaml`, `.dockerignore`, `.gitignore`, `.env.example` |

Studio uses the existing Node.js backend. There is no Python service. Existing model adapters handle provider credentials, capability flags, limits, retries, configured fallback and usage accounting. Ask and planning use text output. Editing requests structured replacements. Enable streaming on a model with the streaming capability to see partial text. Routing can send the same context to multiple configured providers.

## API

The following authenticated paths are relative to `/api/editor/projects/{projectId}/`. The app uses the existing Studio session. Each project must be a working copy accessible in that installation.

| Method and path | Behavior |
| --- | --- |
| GET export | Download the saved editable text files as a ZIP within snapshot limits |
| GET tools | Tool IDs, input fields, required output field and type, minimum mode, timeout and risk |
| POST tool | Execute one registered tool with a fresh UUID in `execution`, a `conversation`, `mode`, `tool`, `args` and explicit `confirm` for sharing, writing and running code |
| GET approvals | List reviews for the selected conversation |
| POST approvals | Prepare an operation for review or reject it with its ID in `reject`. After review, submit matching arguments and the ID in `approval` to POST tool. Code patches use their own proposal ID. |
| GET threads | List conversations with optional `query` |
| POST threads | Use `operation` of `new`, `rename` or `delete`, plus `id` and `title` where applicable |
| GET conversation | Last 40 messages for `conversation`, defaulting to `main` |
| POST clear-chat | Remove messages for a conversation |
| GET executions | Most recent 50 jobs for a conversation |
| GET events | SSE for execution `id`. Send Last-Event-ID to resume durable events |
| POST cancel | Stop a running model request or build by `id`. Use `tests.cancel` with the QA run ID for tests |
| GET managed-preview | Render saved HTML for an active preview token. Restart invalidates the old token |

The existing editor and QA routes remain available. GET `/api/health` checks the API. GET `/api/ready` also probes the Node sandbox when a separate worker is configured. A tool call records status, timestamps, identifiers and a bounded result summary. Lifecycle events persist for approximately one day and job metadata for 90 days with cleanup on subsequent calls. Partial model text stays in memory. SSE reconnection never submits another tool request. A reused execution ID returns 409. Limits are eight simultaneous tool requests and 60 starts per project per minute.

## Migration and local operation

Stop Studio and back up the data directory before upgrading. Keep the existing credential key. On startup the transactional migration of `github.sqlite` to version 4 keeps version 3 conversations and jobs and adds durable approvals, audit triggers and delegation links. To roll back, restore the matching pre-upgrade backup and application together. Pending proposals survive restart until expiry. Restart marks interrupted assistant work failed. Check the working tree before retrying.

Use Node.js 22.15 or newer with Git. Run `npm ci` and `npm start` and visit `http://127.0.0.1:4173`. Leave `STUDIO_WORKER_SOCKET` unset for the existing local Docker runner. For the tested local model, run Ollama on loopback with `qwen2.5-coder:0.5b`. Select it under Settings with streaming, JSON and sampling capabilities. The small model has limited context and can generate unusable proposals.

## Container deployment

The API image runs as a non-root user. Compose binds the API to local port 4173 and stores SQLite and projects in a named volume. It requires a separate host worker. The API container never needs the Docker daemon socket. The worker accepts only fixed test, build, status and cleanup operations on a private Unix socket. It requires local Docker access and runs project tests and builds inside separate restricted containers. Locked dependency installation uses the network with package lifecycle scripts disabled. The Vite build and tests run offline.

Use a Linux host where the worker user and the container user have matching numeric UID 1000 and the host can share Unix sockets. Stop any other server using 4173. Set `STUDIO_SETTINGS_PASSWORD` in the shell without committing it. Start the worker from the repository root in one terminal.

```sh
docker pull node:22-bookworm-slim
mkdir -m 700 .studio-worker
node scripts/execution-worker.mjs .studio-worker/run.sock
```

In another terminal run the following checks and start the API.

```sh
docker compose -f compose.yaml -f compose.worker.yaml config --quiet
docker compose -f compose.yaml -f compose.worker.yaml up --build -d
curl -fsS http://127.0.0.1:4173/api/ready
```

Keep the worker running. Use `docker compose -f compose.yaml -f compose.worker.yaml down` before stopping it. Docker Desktop may not share host Unix sockets. Use the local Node installation on macOS. Container loopback is separate from host Ollama. The Compose example does not provision a model, browser test image or credential key. Supply a stable `STUDIO_CREDENTIAL_KEY` through a protected runtime configuration to store provider credentials. Never bake it into the image.

## Verification and limits

- `npm test` exercises the HTTP adapter, permissions, tool dispatch, cancellation, stale changes, previews, Git and persistence.
- `node scripts/check-foundation.mjs .studio-data` verifies migration and restart on a copy. The test reopened one release and three editable projects.
- `node scripts/check-copilot-model.mjs` uses a disposable project and local Ollama. The live check read Cedar87, proposed Maple39 and verified saved content after approval.
- `node scripts/check-assistant.mjs <fixture-directory>` expects a standalone Vite manifest and registry-pinned npm lock. With the worker socket set, it reproduced a missing import, built a corrected index page, and distinguished one failing and one passing Node test.
- The API image built and passed an isolated startup check. The complete Compose stack, browser interaction and external cloud providers were not verified together.

This is a single-owner Studio installation. Authenticated local sessions share projects. It does not isolate independent tenants. The preview serves saved HTML and built assets. It does not launch arbitrary framework development servers. Visual mapping is limited to supported HTML elements. Delegation runs one scheduler step. Model agents need a library project assignment. The pull request outline is a draft. The assistant does not publish, merge or delete branches. Timeouts use cooperative cancellation and existing service limits. Snapshot limits are 150 files, 3 MB and 20 snapshots per project. Syntax validation and a preview build alone cannot establish production readiness.
