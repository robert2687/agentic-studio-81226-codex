# Studio Copilot architecture

## Phase 0 audit at d93dabb

| Area | Finding before this revision | Integration decision |
| --- | --- | --- |
| Frontend | Implemented. Browser modules in public and src render the editor, explorer, source tabs and assistant. React is a supported project dependency. | Extend the existing application editor and theme. |
| API | Implemented. Node HTTP in server.mjs mounts editor, QA, settings, library, orchestration, GitHub and release handlers. No Python backend was found. | Reuse the session, routing and JSON helpers. |
| Identity | Partial. Settings issues an eight-hour local session and HTTP checks the origin. All sessions share one workspace owner. | Scope every lookup to the authenticated workspace and working project. Separate installations are needed for separate owners. |
| Persistence | Partial. SQLite version 3 in github.sqlite contains threads, messages, jobs and events. Source proposals are volatile. | Add an append-only migration for approvals. Preserve legacy rows. |
| AI | Implemented. settings/store.mjs resolves configured models, budgets, retry policy and usage. settings/providers.mjs handles streaming and credentials. | Keep model output advisory. Validate replacements independently. |
| Context | Implemented with limits. Git lists tracked and non-ignored files. Selected source, visual selection, diagnostics and reviewed library entries feed chat. | Preserve explicit context sharing and bounded search. |
| Agent coordination | Partial. orchestration/store.mjs schedules real tasks and checks definition permissions. The Copilot agent mode only called planning and coding roles. | Bridge the existing scheduler using an allowlist and project ownership checks. |
| Editor | Partial. Atomic file comparisons, snapshots, rollback and syntax checks exist. Restart breaks pending review. | Bind approval to exact changes and preserve trusted state across restart. |
| Runtime | Partial. Vite preview and QA use Docker directly or through a private socket worker. The inline renderer bundles selected libraries. No unrestricted host terminal exists. | Retain fixed templates. Check preview reachability and surface errors separately from compilation. |
| GitHub | Partial. Existing source control implements Git operations and remote publishing gates. Copilot offers a draft PR and local preparation. | Keep publication outside the model. |
| Deployment | Partial. Dockerfile and Compose serve frontend and API together. Host worker needs a private socket. SQLite uses a data volume. | Keep application assets same-origin and Docker access out of the API container. |
| Verification | Node test runner, migration smoke, live local model and isolated Docker fixture scripts exist. Browser, cloud models and full Compose interoperability require independent verification. | Report evidence separately for each check. |

## Boundaries

Browser and model data are untrusted. Session checks precede project resolution. Registry validation precedes handler dispatch. Only selected, saved files may enter proposals. Builds and tests use resource-limited containers. Package installation requires network access and uses locked packages without lifecycle scripts. Test and build execution is offline. Review project content for secrets before sharing it. A model answer is never a test result.

## Integrated implementation

| Phases | Runtime and source files |
| --- | --- |
| 1–3 | The existing Node 22 API owns the session, model routing and project selection. No Python or FastAPI backend was present. `server.mjs`, `editor/routes.mjs`, `editor/store.mjs` and `editor/executions.mjs` connect project files, threads, streaming events and pending reviews. |
| 4–5 | `editor/copilot.mjs` exposes 35 tools and six aliases. `editor/approvals.mjs` checks the operation against saved review data. `source-control/github.mjs` migrates github.sqlite to v4. Review the diff before applying a proposal. A changed source invalidates the review. |
| 6–7 | `editor/preview-controller.mjs` and `editor/preview-server.mjs` manage a temporary HTTP process on a private socket. It serves compiled HTML. `editor/validation.mjs` reports compiler failures. `editor/vite-preview.mjs`, `quality/store.mjs` and `scripts/execution-worker.mjs` bind isolated work to captured input. |
| 8 | Local Git operations require review through Copilot. Publishing remains in the existing source control flow. `editor/delegation.mjs` links one scheduler step to a conversation. |
| 9–10 | `public/application-editor.js` and `src/styles/globals/studio.css` provide operation review, logs and agent controls. `platform/audit.mjs` handles audit integration. Existing direct editor routes retain separate checks. |
| 11 | `application-editor.test.mjs`, `platform.test.mjs`, `copilot-approval.test.mjs`, `scripts/check-foundation.mjs` and `scripts/check-copilot-model.mjs` cover compilation, storage, permissions, Git, delegation and live model checks. |

## Operating and verifying the service

See [Development Assistant](development-assistant.md) for the API, backup, rollback and worker commands. Keep the existing Dockerfile, compose.yaml and .env.example. Set STUDIO_SETTINGS_PASSWORD for Compose. STUDIO_WORKER_SOCKET must point to the worker socket visible inside the API container. Keep Docker access on the worker host.

The Node suite passed 96 tests. A separate local Ollama check read Cedar87 and changed it to Maple39 after reopening storage and approving the patch. A Docker fixture exercised failed and successful builds and tests. The migration check reopened three projects and one release after a retry with a bounded SQLite lock wait. The built image served a successful health response in isolation.

These checks do not establish browser usability, full Compose networking, remote GitHub publication, hosted model behavior or tenant isolation. Use a single trusted owner. Validate these deployment assumptions before exposing the service.
