# Agentic Studio 2.0 foundation

This inventory covers the local checkout, including the Application Editor work in progress when the foundation phase began. Implementation status is based on reachable routes, code paths, storage, and verification. The foundation phase keeps the existing frontend and services and introduces no 2.0 feature screens.

## 1. Current architecture and working capabilities

| Area | Actual owner and behavior |
| --- | --- |
| Frontend and routing | Vanilla JavaScript ES modules, HTML, and CSS. `public/app.js` dispatches URL hashes for Home, Projects, Active Session, Prompt Library, Settings, GitHub deep links, and application editing. `public/workspace.js` manages resizing, window docking, floating, and layout presets. |
| Backend and services | Node.js `node:http` in `server.mjs`, bound to loopback. The server serves static assets, dispatches HTTP to Settings, GitHub, and Editor, and starts generation runs. There is no separate backend framework, queue, or worker service. |
| Databases and persistence | Studio uses `node:sqlite`. `settings.sqlite` owns configuration, encrypted model/provider credentials, measured usage, and audit records. `github.sqlite` owns GitHub accounts, project metadata, and editor history. Saved runs and release bundles are JSON files. Working files are Git worktrees on disk. Generated full-stack apps use their own `app.sqlite` at runtime. |
| Authentication and authorization | Loopback host and same-origin mutation checks protect the server boundary. Settings uses an in-memory, eight-hour, HttpOnly, SameSite=Strict cookie. A password is optional and configured by environment. The session protects Settings, GitHub, Editor, and configured model runs. Built-in generation, read-only run APIs, and legacy environment-configured model routes retain their existing policy. There are no Studio users, roles, project ACLs, or team tenancy. |
| AI providers | `settings/providers.mjs` implements OpenAI, Anthropic, Gemini, Azure OpenAI, OpenRouter, Ollama, and OpenAI-compatible endpoints. Saved provider and model configurations have discovery or connection checks, explicit capabilities, and usage reporting. Endpoint types restrict allowable hosts and connections. |
| Model routing | `settings/store.mjs` resolves enabled, compatible models by role, combines global/provider/model/agent overrides, enforces request and budget limits, and applies retry and fallback policy. The build form supports built-in, registry, agent-specific, and legacy environment routes. |
| Agents and orchestration | `engine.mjs` runs a fixed seven-stage pipeline with cancellation and bounded regeneration after eligible failures. Planning can use a model to return a structured specification. Research, design, coding, testing, review, and deployment roles can add advice where configured. There is no independent agent-run queue, general tool dispatcher, or graph scheduler. |
| Application generation | `engine.mjs`, `prototype.mjs`, and `fullstack/generator.mjs` render supported static prototypes and schema-driven Node.js/SQLite projects. Checks cover required files, syntax, static markup, and in-memory records CRUD where applicable. A completed run produces preview HTML, source, and ZIP. |
| Projects and files | `source-control/github.mjs` stores project metadata and maps a release to its editable working copy. `source-control/git.mjs` centralizes path validation, safe writes, stale-edit checks, and scoped Git subprocesses. Existing runs can be browsed without a Git worktree. Edited worktrees and original verified releases are separate. |
| GitHub | `source-control/` handles GitHub App OAuth and scoped token connections, repositories, clone/import, diffs, stage/commit/branch operations, fetch/pull/push, PRs and reviews, and Actions monitoring. Publishing requires confirmation. The publishing workflow scans selected staged changes and outgoing history for common secret patterns. |
| Editor and preview | `editor/` and `public/application-editor.js` provide Visual, Code, AI, and Live Preview modes over one worktree. The editor supports text snapshots, saved-edit undo/redo, and approved AI replacements. The preview compiles supported browser modules and renders in a sandboxed iframe with a restrictive CSP. It does not execute project servers, Git hooks, or package build scripts. |
| Tests | `node --test` covers the generation engine, Settings, native Git behavior, GitHub with mocked HTTP responses, and the editor. The new foundation tests cover migration behavior, request errors, and audit metadata. The separate smoke script starts and restarts the server with a temporary data directory. |
| Security and configuration | Model and GitHub credentials stay server-side and are encrypted at rest with an operator-provided key. Settings exposes masked configuration, budgets, diagnostics, and credential-free backup. Browser storage contains workspace, appearance, draft, and editor navigation preferences. It does not store provider or GitHub credentials. |

### HTTP surfaces observed

- Public local surfaces include the application shell, `GET /api/config`, prompt-library reads, run history, release files, sandboxed previews, and ZIP exports. The run API also supports creation and cancellation.
- `/api/settings/session` establishes the local session. Authenticated `/api/settings/*` covers configuration, usage, diagnostics, backup, and the existing release checks.
- Authenticated `/api/github/*` and `/api/editor/*` operate on Studio-managed projects. The GitHub OAuth callback uses its separate browser-bound state check.
- Browser navigation and local-storage keys remain in place. The foundation preserves the existing response fields and adds a request correlation header plus codes on shared HTTP failures.

## 2. Gap analysis

| Planned module | Status | Evidence and remaining gap |
| --- | --- | --- |
| Agent Orchestration Center | PARTIALLY IMPLEMENTED | Stage progress, model routes, and role controls are live. Independent executions, durable tasks, run coordination, and approvals for general tools are absent. |
| AI Debugging Assistant | PARTIALLY IMPLEMENTED | Error-log extraction and validated AI file proposals work. There is no debugging session that correlates runtime failures with source and retests repairs. |
| Automated Testing Center | PARTIALLY IMPLEMENTED | Release checks and project source diagnostics exist. There is no general test runner, suite configuration, coverage view, or durable test-run history. |
| Project Architecture Explorer | PARTIALLY IMPLEMENTED | Project and file browsing work. The app does not extract dependencies or render architecture relationships. |
| Database Management Studio | NOT IMPLEMENTED | Exported apps contain SQLite and record APIs. Studio has no managed database connections, schema browser, query workbench, or database migration tools for projects. |
| API Development Center | NOT IMPLEMENTED | Generated CRUD API templates work. Studio has no API design, request runner, contract editor, or API collection management. |
| Prompt & Context Manager | PARTIALLY IMPLEMENTED | The prompt library, agent instructions, and brief attachments exist. Prompt editing, versioning, reusable context sets, and per-run provenance are absent. |
| Extension Manager | NOT IMPLEMENTED | No extension manifest, loading, isolation, permissions, installation, or update lifecycle. |
| Deployment Center | BLOCKED | GitHub pushes and Actions monitoring are release tools. Automated deployment needs a selected hosting target, an execution boundary, credentials, and approval and rollback policy. There is no deploy executor. |
| Model Comparison Lab | NOT IMPLEMENTED | Individual model tests and usage metrics exist. Experiment datasets, paired execution, scoring, and comparison results are absent. |
| Visual Workflow Builder | NOT IMPLEMENTED | The fixed generation pipeline and on/off check settings do not expose graph authoring or execution. |
| Project Templates | PARTIALLY IMPLEMENTED | Built-in renderers and a custom full-stack schema input exist. There is no project template catalog, persisted template definition, or template lifecycle. |
| Security & Compliance Center | PARTIALLY IMPLEMENTED | Settings Security, encrypted credentials, audit activity, and publish checks exist. There is no compliance policy evaluation or project dependency scanning. |
| Observability Dashboard | PARTIALLY IMPLEMENTED | Measured model usage, costs, and latency are recorded. There are no distributed traces, host metrics, or alerting pipeline. |
| Project Knowledge Base | NOT IMPLEMENTED | Files and prompts can be used as input. There is no persistent knowledge corpus, indexing, search, or citation provenance. |
| Project Command Center | PARTIALLY IMPLEMENTED | Projects, run details, editing, and Source Control work. There is no unified project health, work queue, or activity overview. |

## 3. Module boundaries and backend contracts

Keep `server.mjs` as the composition root. Keep the existing owners for generation, providers, Settings, Git, and editing. `platform/` owns transport conventions, database migrations, the audit envelope, and the existing release-workflow adapter. Future feature directories should own their routes and persistence and call the following ports. Pass identifiers and scoped data across boundaries. Keep database handles, absolute paths, credentials, and process details inside the owning service.

| Port | Version 1 contract | Existing implementation or adoption point |
| --- | --- | --- |
| Project Management | `list()`, `get(projectId)`, `openRelease(runId)`, `copy(projectId, name)` return a project descriptor with opaque identity, release link, and optional repository metadata. | Git project metadata and editor entry points. Generation retains ownership of immutable release IDs. |
| Agent Execution | `start({projectId, role, inputRefs, modelSelection, approvalRef}) → runId`, `get(runId)`, `cancel(runId)`. Tasks report qualified outcomes and optional evidence references. | A future agent runner may call the existing configured role and model services. Current stage/advisory execution stays in the engine. |
| Model Invocation | `invoke(selection, role, {system, prompt, images, max, signal}, validate) → {value, tokens, model} or null`. Invocation owns compatibility, retries, measured usage, budgets, and credentials. | Current Settings store implements this shape. Credential material never appears in the result. |
| Tool Execution | `execute({projectId, callerRunId, toolId, input, approvalRef, signal}) → {status, resultRef}`. Resolve the tool ID against a registry, validate per-tool inputs and permission scope, and use an isolated runner if execution is required. | No generic dispatcher exists. Keep direct Git and file operations behind their current service APIs. |
| Workflow Execution | `run({workflow, run}) → {output}` for existing release checks. Future jobs use `start({definitionId, revision, projectId, inputs, idempotencyKey}) → runId`, `get(runId)`, and `cancel(runId)`. | Existing runnable checks now use the release adapter. A graph executor and durable scheduling are future work. |
| File Operations | `list(projectId)`, `read(projectId,path)`, and `write(projectId,{path,contents,expected})`. A stale `expected` fails with conflict semantics. Changes apply to the working tree identified by `projectId`. | Editor and Git worktree helpers. Multiple-file proposals are validated and reviewed before applying. |
| Event Logging | `append({version,type,requestId,at,scope,method,route,status})` for completed mutations. Future domain event types can use correlation and causal IDs, project/run IDs, and a type-specific allowlist. | The HTTP audit adapter writes the four fields accepted by the existing audit table. The response exposes request correlation for the current request. |
| Testing | `run({projectId, revision, suiteRef, isolationProfile, signal}) → {status, artifactRefs}`. Distinguish passed, failed, cancelled, and setup errors. Results identify the exact tested source revision. | The engine owns its present source and records checks. Arbitrary project tests require an isolated runtime and a future test service. |
| Deployment | `plan({projectId, revision, targetId}) → planId`, `apply({planId, approvalRef, idempotencyKey}) → deploymentId`, `get(deploymentId)`. Bind approval to the reviewed target and revision. | Reserved for a future target adapter. Git push retains its existing independent approval rules. |
| Credential Management | `status(ownerId)` exposes availability, `replace(ownerId, secret, approval)` and `remove(ownerId, approval)` require authorization. Consumers request an operation using a credential reference. | Settings and GitHub have separate server-held vaults. Any future shared abstraction must keep their existing encryption and lookup boundaries and avoid a general secret-returning HTTP API. |

The first HTTP contract is the existing set of routes. New public contracts can use `/api/v2/<module>` with explicitly versioned payloads. Keep status semantics for auth required, invalid input, conflicts, and missing resources. Preserve the current `{error}` field and supply a stable `code` for new typed failures. Treat missing IDs, unsupported transitions, and failed setup as failures rather than success responses. Keep independently retried writes idempotent when adding durable jobs.

## 4. Persistence and migration requirements

Both SQLite files passed the read-only integrity check before the changes. The inspected working directory had ten completed release files and no persisted Git projects or editor revisions. The verification fixture exercises a populated Git project independently of that empty live project table.

| Entity | Current representation | Migration requirement |
| --- | --- | --- |
| Projects | `github.sqlite/git_projects` plus release run IDs for generated entries before a working copy is opened. | Reuse both identifiers. Introduce a stable project read model only if cross-module discovery warrants it. Preserve the optional run link. |
| ProjectFiles | Source in Git worktrees and immutable bundles in run JSON. | Keep bytes in their current storage. Add a rebuildable metadata index only if a module needs it. |
| AgentDefinitions | `settings.sqlite/configuration` records for role profiles and model routes. | Reuse role keys. Add immutable configuration revisions only when historical replay needs them. |
| AgentRuns | Generation JSON records show pipeline execution with status, timing, advice, and events. | Reuse existing generation history. Add separately keyed agent runs only for independently started agents. |
| AgentTasks | Stage and completion lists describe the fixed pipeline. | Add a task entity when the future coordinator needs independently retried or concurrent tasks. Do not backfill invented attempts. |
| WorkflowDefinitions | Release checks are code-defined. SQLite holds enablement and approval flags. | Version user-authored definitions separately when there is a graph editor and validator. Keep the existing flags. |
| WorkflowRuns | Generation runs are persisted. Ad hoc release checks currently return results synchronously. | Add durable run/checkpoint records for persisted user workflows. Keep existing generation JSON readable. |
| TestRuns | Current generation events and synchronous release check output. | Add separate test-run records once suites, source revisions, assertion outcomes, and artifacts exist. |
| PromptVersions | Prompt Markdown is versioned by Git. Agent instructions live in configuration. | Preserve source prompts and their paths. Add user-editable immutable prompt revisions when prompt authoring is implemented. |
| KnowledgeDocuments | No persistent knowledge documents. Existing attachments provide per-request context. | Add metadata and project-scoped content storage when indexing and search have a consumer. Baseline optional fields need no backfill. |
| AuditEvents | `settings_audit` holds time, scope, action, and status. Editor and GitHub mutations now use the same path. | Reuse the table and API. Add envelope version, correlation, or event-specific columns only when persisted correlation is needed. |
| DeploymentRecords | Git synchronization timestamps and GitHub Actions runs describe source delivery. | Add deployment records after a target integration can return real results. Do not map Git pushes to deployment success. |

This phase keeps Settings at schema version 2. GitHub/editor advances from version 1 to 2 with the same editor table definitions the preceding editor checkout already used. Installation and upgrade both run ordered transactions. Version 1 databases with existing editor tables retain their rows. Fresh v0 databases receive both steps. Newer or invalid schema versions fail safely. No run JSON, stored Git credentials, project files, or browser keys are rewritten as part of this migration. Back up the Studio directory while idle before a future format migration. Use SQLite backups for consistent database copies. Use the same credential key when reopening encrypted data. No cross-database transactional guarantee is introduced.

## 5. Foundation changes and verification

- Shared HTTP helpers implement bounded JSON-object parsing, loopback and origin checks, session errors, request IDs, response handling, and safe messages for selected infrastructure failures. Existing domain error messages continue to support the current UI.
- Shared audit capture records the HTTP outcome once for Settings, GitHub, and Editor mutations. It stores route templates and status, with no request bodies, raw path identifiers, or query values. GET routes and requests rejected at the loopback/origin boundary are outside this audit interface.
- A shared SQLite migration helper applies each schema step and its version marker in the same transaction. The release-check adapter retains existing workflow flags and delegates execution to the current engine.
- `STUDIO_DATA_DIR` and `PORT=0` support an isolated startup check. The default application still opens its existing data directory on port 4173.

Run `npm test` for unit and repository regressions. Run `node scripts/check-foundation.mjs` for a fresh local HTTP check, or pass an existing Studio data directory as the sole argument to check a temporary copy. The script starts a loopback model fixture, exercises both built-in and role-routed generation, reads existing release files, verifies settings and editor writes on the copy, restarts the copied app, and checks both database schemas.

### Observed results

- `npm test` passed **31 of 31** tests. The migration test reopened a populated Git project with its saved source, undo metadata, and snapshot intact after upgrading the legacy schema marker.
- `node scripts/check-foundation.mjs .studio-data` passed. The isolated app started and restarted, reopened all **10 existing releases**, loaded Settings, served GitHub and Editor routes, and retained a new working-copy edit and snapshot after restart. The script checked both copied database files at schema version 2 and verified that the original release files had identical bytes.
- Built-in full-stack generation completed and produced a preview and ZIP. A prototype was separately generated through the configured planning agent and a loopback Ollama-compatible fixture. The fixture response was observed in the generated title and recorded token usage.
- The inspected working directory had no pre-existing imported working copies to reopen in the HTTP check. The populated migration test covers working-copy persistence. Live GitHub and cloud-provider requests were outside these checks.

### Files changed in this phase

| Area | Files |
| --- | --- |
| Foundation | `platform/http.mjs`, `platform/audit.mjs`, `platform/sqlite.mjs`, `platform/workflows.mjs` |
| Integration | `server.mjs`, `engine.mjs`, `settings/routes.mjs`, `settings/store.mjs`, `source-control/routes.mjs`, `source-control/github.mjs`, `editor/routes.mjs`, `editor/store.mjs` |
| Verification | `platform.test.mjs`, `scripts/check-foundation.mjs` |
| Documentation | `docs/agentic-studio-2.0.md`, `README.md` |

## 6. Risks and blockers

- The security model is for a trusted local machine. Multi-user hosting needs a separate identity model, project-level authorization, credential isolation, and a stronger execution boundary.
- Cloud-model calls, live GitHub writes, and hosted deployments require their own authorized integration verification. The loopback provider fixture tests the real routing and HTTP protocol with controlled model output.
- Built-in generation is schema- and template-based. The current editor preview excludes package-based builds, project backends, and arbitrary imported test suites.
- Run scheduling and Settings sessions are process-local. A restart preserves stored data and requires a new session. In-flight generation is marked interrupted. Future jobs need persisted transitions, cancellation, retry policy, and execution isolation.
- Source filesystem writes and SQLite history are separate resources. The current editor checks stale writes and attempts rollback. Crash recovery and concurrent deployment across multiple server instances need their own designs.
- Credential-backed data depends on the existing encryption key. The Settings configuration backup excludes secrets. A full local backup includes the protected databases, releases, and worktrees.
