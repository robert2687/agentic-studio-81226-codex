# Agentic Studio repository audit and delivery plan

Baseline is commit 4681b47 plus the existing working tree. The checkout already includes uncommitted navigation and Project Memory changes, tests and a 3.0 report, as well as prior app and server edits. These are separate from this audit. Preserve them and review their diff independently before release. This report describes code paths, not certification of external services.

## Architecture and evidence

| Area | Present in this checkout | Gap or compatibility consideration |
| --- | --- | --- |
| Shell | public/index.html and public/app.js dispatch hash routes. public/workspace.js manages docked panels and layouts. Six sidebar groups are in the working tree. | Keep hash links and stored layout keys. Check narrow screens, collapsed navigation and keyboard focus. |
| Server | server.mjs starts a single loopback Node HTTP process. platform/http.mjs provides origin and host checks, body limits, request IDs and compatible errors. platform/audit.mjs records filtered outcomes. | settings/routes.mjs uses expiring in-memory local sessions. Restart requires reauthentication. Public run reads and local generation have different rules from protected settings and editor routes. There is no tenant boundary. |
| Storage | Eight SQLite stores use platform/sqlite.mjs with transaction-per-version migrations. Settings owns credentials and usage, GitHub owns editor history, and agents, quality, library, technical, workflows and command own their respective state. JSON releases and Git working files are separate. | No atomic migration across stores. Older code rejects newer versions, including working-tree library v2. Preserve a consistent backup before upgrading. Existing foundation checks omit stores from copy and integrity coverage. |
| Generation | engine.mjs supports built-in generation, configured models and image inputs to vision planning. prototype.mjs and fullstack/generator.mjs render supported project structures. | Screenshot input alone does not establish faithful component reconstruction or behavior. Verify capability routing, assumptions and editable output with image fixtures. |
| Editing and Git | editor/visual.mjs handles supported HTML and styles. editor/store.mjs implements undo, redo, snapshots, comparison, stale checks and confirmed restore. source-control handles worktrees, GitHub and publishing. | Selective restore, broader component editing and concurrent agent writes require separate checks. Keep release artifacts distinct from editable copies. |
| Agents and workflow | orchestration/store.mjs persists tasks, approvals, retries and cancellation. workflows/store.mjs runs graphs with model, test, deployment and GitHub nodes. orchestration/contracts.mjs and workflows/registry.mjs define tools. | No integrated MCP manager or installed MCP SDK. Cross-run pause/resume, cumulative spend limits, isolated writers and unified backend approval enforcement need work. |
| Models and knowledge | settings/store.mjs and providers.mjs implement provider configuration, capabilities, budgets and fallback. library.mjs has FTS5, versioned documents, assignments and model trials. | Local project scope does not isolate different users. Provenance is caller-declared. Verify fallback capabilities and reproducible evaluation datasets before claiming automated regression scoring. |
| Operations | quality/ contains discovery, diagnostics and Docker runners. technical/ provides database and API tools. platform/command.mjs aggregates checks, traces and usage. | A log panel does not supply isolated interactive terminals. Unified replay, complete health reports and live deployment status remain to be verified or extended. |

## Dependencies and compatibility

Node v22.23.4 and Git 2.56.1 were detected. README specifies Node 22.15 or later while package.json and package-lock.json allow 22.0. Validate the minimum runtime against node:sqlite, backup and FTS5 before tightening the manifest. Node emits an experimental SQLite warning. Docker CLI presence does not establish daemon or image availability.

npm ls --depth=0 resolved all 11 direct dependencies. OpenTelemetry API 1.9.1 and SDK trace base 2.12.2 support tracing. Acorn 8.19.2, acorn-walk 8.3.5, parse5 8.1.1, esbuild 0.28.2, Prettier 3.10.3, diff 9.0.0 and yaml 2.9.1 support code and configuration processing. mysql2 3.27.0 and pg 8.23.1 provide database drivers. This inventory does not assess vulnerabilities. Reinstall native tooling for the target platform. Keep STUDIO_DATA_DIR, STUDIO_SETTINGS_PASSWORD and STUDIO_CREDENTIAL_KEY behavior unchanged.

## Prioritized plan

1. **P0, Phase 1** — Share a single store inventory in the foundation verification script. Exercise database copying, restart, schema versions and integrity on temporary fixtures. Reuse existing HTTP, audit and migration utilities. No production schema or route changes.
2. **P0, before further features** — Validate a populated disposable upgrade and rollback rehearsal. Reconcile Node support, document public versus authenticated routes and decide whether local single-user operation remains the deployment target. Require explicit review before starting Phase 2.
3. **P1, Phases 2–3** — Review the pending memory implementation against provenance, permission revocation and project boundaries. Then select an MCP SDK and design restricted transports, per-agent grants and approval checks. Verify denial and timeout paths before enabling tools.
4. **P1, Phases 4–5** — Extend existing task and workflow stores with isolated changes, conflict handling and bounded pause/resume. Test restart, cancellation and aggregate limits before unattended operation.
5. **P2, Phases 6–9** — Extend source-backed editing, image generation, routing and evaluation. Gate on source round trips, capability checks and repeatable fixture outcomes.
6. **P2, Phases 10–13** — Add selective restore, correlated replay, isolated development tools, health exports and dashboard coverage. Check approvals and accurate unavailable states at every stage.
7. **Release gate, Phase 14** — Run end-to-end migration, accessibility, browser, GitHub, provider, Docker and regression checks with approved environments. Record unavailable services separately.

## Phase 1 verification record

Only scripts/check-foundation.mjs changed for infrastructure. One inventory now governs copy selection and post-restart schema and integrity assertions for all eight stores. Failures identify the store. No application code, dependencies, migrations, production data or environment settings changed in this pass.

- Before the script change, npm test passed 75 of 75 tests.
- After the change, node --test platform.test.mjs passed 5 of 5 tests. Script syntax and git diff --check passed.
- The foundation script passed with eight disposable version-zero databases containing fixture rows. The copied databases passed schema and quick_check assertions after startup and restart. Original fixture rows and version markers remained intact. The smoke test exercised Settings, editor persistence, release testing, built-in generation and a local Ollama fixture.
- No existing releases or editable projects were supplied. This is not a populated production upgrade test. Live providers, GitHub, Docker execution, external databases and browser behavior were outside this check.
