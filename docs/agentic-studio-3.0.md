# agentic-studio-81226-codex · First increment

## Phase 0 · Audit

The checkout uses Node 22, node:http on loopback, browser ES modules, SQLite stores, Git worktrees and JSON releases. The server already mounts editor, GitHub, orchestration, workflows, command, technical, quality, library and settings services. The existing library has revision history, optimistic concurrency, SQLite FTS5, scope validation, agent permissions and bounded context. No MCP SDK is declared in package.json. The initial working tree contained edits in public/app.js and server.mjs. Baseline npm test passed 74 tests. This inventory does not certify external integrations.

## Phase 1 · Navigation and persistence

public/index.html, public/app.js and public/styles.css group existing routes under Create, Build, Agents, Connect, Operate and Control. Integrations opens #settings/github. Project Memory opens #library/knowledge. The application editor remains accessible through projects.

library.mjs uses the existing migration runner to add trials_by_project on trials(scope) in library.sqlite v2. Existing document JSON and release data need no conversion. Back up the database before upgrading because the previous version's migration runner rejects newer schemas. No new environment variables, credentials or runtime dependencies.

Platform and library tests passed 11/11. scripts/check-foundation.mjs passed on temporary data with a loopback model fixture. It reopened zero existing user projects. Browser layout and keyboard navigation remain unverified.

## Phase 2 · Project Memory

public/library.js extends the Knowledge tab with a dashboard, category and review filters, source and origin labels, assignment versions and a review checkbox. Select a working project, save an entry, review it and use Assignments to select relevant versions within budget. The dashboard reports assignment pins, not proof of model delivery. Entries are manually recorded. No automatic extraction or semantic ranking.

The existing authenticated POST /api/library handles overview, search, save, history, restore, delete, preview, assign and test. Use kind=document and the working project ID as scope. library.mjs checks the latest and requested revisions before sharing. Restoring marks a new revision unverified. Review requires explicit confirmation. Agent use requires receiveContext. Known credential patterns are rejected on save and context retrieval. Detection is heuristic. Keep secrets out of memory.

Origin is caller-declared. Older documents and manual clients retain explicit assignment compatibility. Local sessions can access all working projects. There is no multi-user ACL. Deletion hides an entry and removes it from search while retaining revisions. Previously delivered context cannot be recalled.

library.test.mjs covers draft rejection, pinned versions, restore, project boundaries and restart. scripts/check-command.mjs verifies HTTP session protection, blocked preview and persistence. npm test passed 75/75 and the command smoke test passed with local fixtures. Live GitHub and cloud models were not exercised.

## Next increment

Phase 3 covers MCP SDK selection, restricted transports, credential references, agent grants, approval enforcement and sanitized activity. Phases 3–14 remain outside this increment. Recheck existing implementations against each acceptance criterion before extending them.
