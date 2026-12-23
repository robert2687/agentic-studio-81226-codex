# Development assistant

Open an editable working project and expand **AI Assistant** in the file explorer. Select the saved files you want to share. Include the manifest, README or build configuration when relevant. The initial selection follows the active file. Review the selection before authorizing a request. Agent routing can send the same context to both planning and coding providers, including configured fallbacks.

## Architecture and files

- `public/application-editor.js` and `src/styles/globals/studio.css` provide the editor panel, expandable chat, selected source and HTML component context, diff review and process controls. The home generation form stays separate.
- `server.mjs`, `editor/routes.mjs` and `editor/assistant.mjs` use the existing Node.js server, local session, project lookup, Project Memory preview and model registry. This repository has no Python web backend.
- `editor/store.mjs` validates selected paths and unique replacement fragments. A new file needs an explicit unused path. Approval uses a project-bound, expiring proposal ID. Under the project lock, the editor compares source, validates proposed content, snapshots the working copy, writes through version history, reads files back and reports validator results.
- `source-control/github.mjs` removes messages on project purge. Startup creates the additive SQLite table `assistant_messages(project, role, content, created)` in the source control store. Each project retains 40 sanitized messages. Up to six recent excerpts enter the next request. Clear chat removes that history. It does not erase Git, snapshots, QA runs or provider records.
- `editor/vite-preview.mjs` accepts cancellation. `quality/store.mjs` records project test outcomes. `platform/audit.mjs` recognizes the new mutation paths. The audit contains route metadata, not request bodies.
- `assistant.test.mjs`, `application-editor.test.mjs` and `scripts/check-assistant.mjs` cover assistant fixtures, equivalent CSS minification and isolated execution.

## Authorized operations

The dispatcher uses fixed handlers. Model text has no shell or tool execution privileges. Editor paths below are relative to `/api/editor/projects/{projectId}/`.

| Method and path | Request and result |
| --- | --- |
| GET conversation | Project messages with roles and timestamps |
| POST chat | Mode, model, instruction, paths, optional selection, memory references and diagnostics, explicit sharing confirmation. Returns messages and optional proposal with diffs. The model workflow has a 120 second deadline. |
| POST reject-proposal | Invalidate a proposal ID |
| POST apply-proposal | Proposal ID and explicit confirmation. Returns changed paths, snapshot ID and checks on the saved files. |
| POST clear-chat | Remove the project conversation |
| POST vite-build | Explicit approval for locked dependency installation and isolated Vite preview. Install timeout 120 seconds, offline build timeout 90 seconds. Returns preview URL or error. |
| GET preview | Saved HTML preview in an isolated frame |
| POST /api/quality/projects/{id}/run | Explicit confirmation and discovered test paths. Returns a queued run ID. |
| GET /api/quality/runs/{id} | Status, case results, summary and logs |
| POST /api/quality/runs/{id}/stop | Request cancellation of a queued or running test |

Ask only provides guidance. Edit proposes changes. Agent first requests a plan and then a coding proposal. Build and test actions require separate confirmation. Stop task aborts the HTTP request for chat or build, or requests QA cancellation. A disconnected provider may still bill an in-flight call. Open Git changes to use the existing source control workflow.

## Verification and limits

The repository suite passed 92 tests. The assistant integration test uses real temporary working copies and SQLite with a deterministic model adapter. The Docker smoke check used Vite 6.4.1 and a temporary npm lock. It observed a missing import, then a successful build, then one intentional Node test failure and one pass. Repeat with `node scripts/check-assistant.mjs <fixture-directory>` using a standalone registry-pinned Vite package.json and package-lock.json. Installation uses the network. The script runs only its own example source.

A preview build verifies the preview pipeline, which can adapt generated source. It does not establish production readiness. An editor validator covers syntax for supported formats only. Results describe the saved files at execution time. Rerun after changes. Snapshot limits are 150 files, 3 MB and 20 snapshots per project. Pending proposals expire after 30 minutes or a restart.

The assistant uses the local Studio session trust boundary. It has no separate tenant ownership system. Secret filters are heuristic. Review context before sending. Responses arrive as complete messages. Formatting supports a subset of Markdown. There is no generalized schema registry, autonomous Git publishing, arbitrary development server, automatic repair loop or separate background delegation queue. Visual mapping is limited to supported HTML elements. Browser interaction and live provider calls were not verified.
