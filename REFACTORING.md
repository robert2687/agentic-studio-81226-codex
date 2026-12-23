# Studio simplification

Local branch refactor/studio-simplification starts at 58de2ec. The change reduces primary navigation, merges repeated shortcuts and replaces the tab-only release editor with a direct route into the working copy. The initial visible control count fell 42.6% in the measured viewport. No dependencies or database migrations were added.

## Consolidation

Removed the repeated Home quick-action grid, duplicate project confirmation form, transient file edit map, six local DOM factories and four local action-button factories. Shared session handling supports project reads. Project updates reuse the dashboard service. The build form coalesces draft writes over 250 ms and flushes on page exit. Submissions guard against repeat clicks. Assistant controls and build logs are created on demand. Leaving the editor removes its preview frame.

## Startup

Use Node 22.15 or later and an installed checkout. Run npm ci only when dependencies need installation. Start the regular workspace with npm start. For an isolated instance on an unused port run the following from the repository root.

```sh
STUDIO_DATA_DIR="$(mktemp -d)" PORT=4203 npm start
```

Open [local Studio](http://127.0.0.1:4203/#studio). Run npm run check for automated verification.

## Rollback

Stop the updated server first. Keep any open drafts saved. To use the original version without discarding these uncommitted changes, create a separate checkout and start it on a free port.

```sh
git worktree add --detach ../studio-baseline 58de2ec
cd ../studio-baseline
npm ci
PORT=4204 npm start
```

The baseline checkout has its own default data directory. To use an existing workspace, stop all servers using it first and set STUDIO_DATA_DIR to the existing absolute directory. No data restoration is required. New interface and favorite preferences are ignored by the baseline.

## Scope limits

The UI has one authoring editor. Generation and saved-file editing retain distinct assistant contexts. The project state is shared within the editor, while specialist pages reload their own service snapshots. Settings still owns GitHub account and pull request screens. This pass did not redesign model streaming, worker concurrency, every HTTP client, or every legacy style. See TEST-REPORT.md for verification boundaries.

## Modified source and test files

- application-editor.test.mjs
- public/app.js
- public/application-editor.js
- public/github.js
- public/index.html
- public/orchestration.js
- public/quality.js
- public/settings.js
- public/technical.js
- public/workspace.js
- scripts/check-foundation.mjs
- server.mjs
- src/app/AppRouter.js
- src/components/dashboard/Dashboard.js
- src/components/ui/elements.js
- src/features/projects/projects.js
- src/styles/globals/studio.css
- studio.test.mjs

Additional files include AUDIT.md, ARCHITECTURE.md, REFACTORING.md, UX-IMPROVEMENTS.md, TEST-REPORT.md and three images under docs/screenshots.
