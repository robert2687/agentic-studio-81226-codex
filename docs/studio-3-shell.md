# agentic-studio-81226-codex shell and dashboard

## Architecture

Studio runs in the browser as native ES modules. A single Node HTTP process serves the UI and existing APIs on loopback. SQLite stores settings, usage, GitHub accounts and project metadata, agent and workflow runs, quality reports, the technical workspace, the library, and Command Center activity. Working trees use Git, and generated releases use JSON and generated project files. There is no separate Python service in this checkout.

The new `src/app` modules own route parsing, the shell, and service entry points. `src/components` contains the dashboard, palette, status, and shared UI. `src/features` contains feature-specific routes and formatting used by those components. `src/services` contains authenticated browser requests and the server-side dashboard projection. `src/styles` contains tokens, themes, and shared rules. Existing generator, editor, GitHub, model, and runtime implementations are still served through their established entry points.

## User workflows

- Home shows real editable projects, releases, agent activity, checks, and recorded usage. Inspect a project for its Git branch, source technologies, and links to detailed reports and architecture.
- The command palette opens with Cmd+K or Ctrl+K. Search project names, up to ten recent working copies for supported filenames, linked GitHub repositories, configured agents, settings, and commands. A file result opens the matching file in Code Editor.
- Recent Projects offers rename, duplicate, archive, and recovery. Confirm Delete to move an item to Recently Deleted. Restore returns it to the active catalog with its working files and history. Studio keeps the Git directory for both archive and deletion.
- The standard layout and panel sizes continue to use existing browser preferences. Settings → Workspace & Windows also saves up to twelve named panel layouts with sizes, positions, mode, density, and scale. The editor continues to remember its tabs by project.
- Narrow screens use an accessible navigation drawer. The dashboard loads separately from the other feature routes.

## Service contracts and persistence

| Interface | Purpose |
| --- | --- |
| GET `/api/studio/runtime` | Loopback runtime response and active build count |
| GET `/api/studio/dashboard?days=7` | Session-protected summary of catalog, usage, and activity |
| GET `/api/studio/search?q=...` | Session-protected navigation results |
| GET `/api/studio/project/:id` | Session-protected project metadata and recorded checks |
| POST `/api/studio/project/:id` | Rename, duplicate, archive, restore, or confirmed move to Recently Deleted |

Project lifecycle fields extend existing project JSON. There is no SQL migration, new environment variable, dependency, or credential store. The existing session and same-origin checks protect workspace data and mutations. Search excludes unsupported editor paths and credential filenames, and client search requests are debounced and cancelled when superseded. Only explicitly listed frontend modules are served under `/src`. Dashboard records omit account credentials, source contents, and project prompts. Unknown model costs and token counts remain unavailable.

## Verification and release limits

All 83 tests passed. The added cases cover route compatibility, project recovery across restart, usage accounting, and credential filename exclusion. The foundation and Command Center integration checks passed with local fixtures, including an approved Ollama-compatible model handoff. A disposable loopback instance verified built-in generation, editor import, search, health, project lifecycle, and recovered source. Browser checks exercised keyboard file navigation, Settings navigation, keyboard resize persistence, named layout restoration, and the navigation drawer and page width at 390 CSS pixels.

This increment does not include an MCP server manager or an end-to-end rollout to cloud providers. GitHub private cloning and deployment, public multi-user hosting, complete WCAG conformance, and automated visual baselines require additional verification. The supplied attachment contained the color and layout brief. No separate reference image was included.
