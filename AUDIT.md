# Studio audit · 58de2ec

Static inventory by source module. Dependencies show representative imports. Exact matches use full file contents. A static scan cannot establish that a dynamic route, listener or dependency is unused.

The shell and legacy controller both dispatch navigation. Preserve hash resolution, consolidate primary selection. Dashboard and Projects repeat lifecycle dialogs and session retries with different refresh and confirmation behavior. Keep the destructive paths intact pending parity tests. Build artifacts and editor tabs overlap in presentation but only the editor owns writable documents. AI generation and file proposals differ in consent and response formats. Reuse their identity and guard submissions. Project tabs refetch the same collection. Draft writes run per keystroke. AI proposal rerenders append duplicate controls. The always-visible dock, window controls and delivery toolbar compete with the prompt. No verified unused package or safe wholesale module deletion identified. SQLite, Git locks, runtime isolation and provider credentials are high-risk boundaries.

| Component | Location | Purpose or entry points | Duplicate of | Recommended action | Risk | Dependencies |
|---|---|---|---|---|---|---|
application-editor.test.mjs | application-editor.test.mjs | application-editor | — | KEEP | Low | node:test, node:assert/strict, node:fs/promises, node:os
clone.test.mjs | clone.test.mjs | workspace, ready, fixtureClone | — | KEEP | Low | node:assert/strict, node:child_process, node:fs/promises, node:os
cloudflare.test.mjs | cloudflare.test.mjs | cloudflare | — | KEEP | Low | node:test, node:assert/strict, ./platform/cloudflare.mjs, ./platform/http.mjs
command.test.mjs | command.test.mjs | record | — | KEEP | Low | node:test, node:assert/strict, node:sqlite, node:fs
routes.mjs | editor/routes.mjs | withDiff, editorRoutes, handle | — | KEEP | High | ./vite-preview.mjs, ../platform/http.mjs, ./validation.mjs, ./visual.mjs
store.mjs | editor/store.mjs | title, createEditor, mustRead, editable | — | KEEP | High | node:crypto, ./validation.mjs, ../source-control/publish.mjs, ../source-control/git.mjs
validation.mjs | editor/validation.mjs | editableName, requireEditable, formatFile, validateFile | — | KEEP | High | esbuild, parse5, prettier, node:path
visual.mjs | editor/visual.mjs | outline, visit, properties, adjacent | — | KEEP | High | parse5
vite-preview.mjs | editor/vite-preview.mjs | collect, createVitePreview, build, getAI | — | KEEP | High | node:crypto, node:fs/promises, node:path, node:os
engine.mjs | engine.mjs | normalize, localPlan, verifiedPlan, repositoryContext | — | KEEP | High | node:fs/promises, node:vm, node:zlib, ./fullstack/generator.mjs
engine.test.mjs | engine.test.mjs | open | — | KEEP | Low | node:test, node:assert/strict, node:vm, ./prototype.mjs
client.js | fullstack/client.js | node, request, status, showForm | — | KEEP | High | —
data.mjs | fullstack/data.mjs | InputError, createStore, validate, recordsEndpoint | — | KEEP | High | node:crypto, node:sqlite
generator.mjs | fullstack/generator.mjs | fullStackSchema, collectionList, identity, localFullStackPlan | — | KEEP | High | node:fs/promises, node:vm, ./data.mjs
server.mjs | fullstack/server.mjs | readBody | — | KEEP | High | node:http, node:fs/promises, node:url, ./data.mjs
style.css | fullstack/style.css | Presentation | — | KEEP | High | —
intelligent-workspace.test.mjs | intelligent-workspace.test.mjs | directory | — | KEEP | Low | node:assert/strict, node:fs/promises, node:os, node:path
library.mjs | library.mjs | render, createLibrary, project, agent | — | KEEP | High | node:sqlite, node:crypto, diff, ./platform/sqlite.mjs
library.test.mjs | library.test.mjs | fixture | — | KEEP | Low | node:test, node:assert/strict, node:fs, node:os
orchestration.test.mjs | orchestration.test.mjs | waitFor | — | KEEP | Low | node:assert/strict, node:test, node:fs/promises, node:path
contracts.mjs | orchestration/contracts.mjs | text, integer | — | KEEP | High | ../platform/http.mjs
routes.mjs | orchestration/routes.mjs | orchestrationRoutes, handle | — | KEEP | High | ../platform/http.mjs, ./contracts.mjs
store.mjs | orchestration/store.mjs | createOrchestration, transaction, selectedModel, saveDefinition | — | KEEP | High | node:crypto, node:sqlite, ../platform/sqlite.mjs, ./contracts.mjs
tools.mjs | orchestration/tools.mjs | sharedText, toolInput, taskTools | — | KEEP | High | ../source-control/publish.mjs, ../source-control/git.mjs, ../editor/validation.mjs, ./contracts.mjs
platform.test.mjs | platform.test.mjs | platform | — | KEEP | Low | node:events, node:fs/promises, node:os, node:path
audit.mjs | platform/audit.mjs | mutationEvent, auditMutations, sqliteAuditSink | — | KEEP | High | —
cloudflare.mjs | platform/cloudflare.mjs | publicHost, tunnelConfig | — | KEEP | High | node:path
command.mjs | platform/command.mjs | summarize, scanSnapshot, auditPackages, createCommand | — | KEEP | High | node:sqlite, @opentelemetry/sdk-trace-base, @opentelemetry/api, ./sqlite.mjs
http.mjs | platform/http.mjs | HttpProblem, problem, requireSession, localRequestProblem | — | KEEP | High | node:crypto
sqlite.mjs | platform/sqlite.mjs | migrate | — | KEEP | High | —
workflows.mjs | platform/workflows.mjs | releaseWorkflows, runReleaseWorkflow | — | KEEP | High | —
prototype.mjs | prototype.mjs | tracker, render, save, calculate | — | KEEP | High | node:crypto
app.js | public/app.js | icon, node, paintIcons, workspaceCommand | — | REFACTOR | Medium | /src/features/workspace/WorkspaceProfiles.js, /src/features/notifications/NotificationCenter.js, /src/features/onboarding/SetupWizard.js, /src/app/AppShell.js
appearance.js | public/appearance.js | validateAppearance, apply, initAppearance, saveAppearance | — | KEEP | Medium | —
application-editor.js | public/application-editor.js | button, field, input, options | — | REFACTOR | Medium | ./appearance.js, ./github.js, +proposal.model),diffs(proposal.changes),
        row(button(
command.js | public/command.js | box, select, table, mountCommand | — | KEEP | Medium | —
git-diff.js | public/git-diff.js | parsePatch, pairedRows | — | KEEP | Medium | —
github.js | public/github.js | button, select, card, link | — | KEEP | Medium | ./appearance.js, ./git-diff.js, +target.value+, +file.previous:file.path;
      const paths=[file.path,...(file.previous?[file.previous]:[])];
      const code=el(
index.html | public/index.html | Shell | — | REFACTOR | Medium | —
library.js | public/library.js | box, field, input, select | — | KEEP | Medium | —
orchestration.js | public/orchestration.js | node, button, link, row | — | MOVE TO ADVANCED | Medium | —
quality.js | public/quality.js | node, button, link, row | — | MOVE TO ADVANCED | Medium | ./github.js
settings.js | public/settings.js | row, card, badge, options | — | REFACTOR | Medium | ./github.js, ./appearance.js
styles.css | public/styles.css | Presentation | — | KEEP | Medium | —
technical.js | public/technical.js | node, button, input, area | — | MOVE TO ADVANCED | Medium | —
workflows.js | public/workflows.js | box, field, input, select | — | KEEP | Medium | —
workspace.js | public/workspace.js | element, control, mountWorkspace, cleanPreferences | — | KEEP | Medium | —
quality.test.mjs | quality.test.mjs | fixture | — | KEEP | Low | node:test, node:assert/strict, node:fs/promises, node:os
browser.mjs | quality/browser.mjs | filePath, serve, comparePng | — | KEEP | High | node:test, node:assert/strict, node:fs/promises, node:path
diagnostics.mjs | quality/diagnostics.mjs | sanitize, diagnostic, relevantFiles, instrumentReleasePreview | — | KEEP | High | ../source-control/git.mjs
discovery.mjs | quality/discovery.mjs | discoverTests | — | KEEP | High | —
docker.mjs | quality/docker.mjs | docker, requirements, parseReport, dockerRunner | — | KEEP | High | node:child_process, node:fs/promises, node:os, node:path
reporter.mjs | quality/reporter.mjs | reporter | — | KEEP | High | —
routes.mjs | quality/routes.mjs | qualityRoutes, handle | — | KEEP | High | ../platform/http.mjs, ../editor/routes.mjs
store.mjs | quality/store.mjs | createQuality, record, reportClient, save | — | KEEP | High | node:crypto, node:sqlite, ../platform/sqlite.mjs, ../platform/http.mjs
check-command.mjs | scripts/check-command.mjs | stop, start, api, wait | — | KEEP | Low | node:child_process, node:fs/promises, node:os, node:path
check-foundation.mjs | scripts/check-foundation.mjs | copyExisting, launch, request, stop | — | KEEP | Low | node:crypto, acorn-walk, acorn, node:assert/strict
tunnel.mjs | scripts/tunnel.mjs | run | — | KEEP | Low | node:fs, node:child_process, node:os, node:path
server.mjs | server.mjs | notify, persist, writeSnapshot, publicRun | — | KEEP | High | ./src/services/workspace/search-routes.mjs, ./src/services/workspace/notifications.mjs, ./src/services/workspace/settings.mjs, ./src/services/workspace/routes.mjs
settings.test.mjs | settings.test.mjs | settings | — | KEEP | Low | node:test, node:assert/strict, node:fs/promises, node:os
providers.mjs | settings/providers.mjs | endpoint, publicIPv4, ProviderError, exchange | — | KEEP | High | node:http, node:https, node:dns/promises
routes.mjs | settings/routes.mjs | settingsRoutes, authorized, handle | — | KEEP | High | ../platform/http.mjs, node:crypto
store.mjs | settings/store.mjs | number, string, params, pricing | — | KEEP | High | ../platform/sqlite.mjs, node:sqlite, node:crypto, ./providers.mjs
source-control.test.mjs | source-control.test.mjs | temp | — | KEEP | Low | node:assert/strict, node:crypto, node:test, node:fs/promises
clone.mjs | source-control/clone.mjs | parseClone, ensureCloneRoot, checkDisk, visit | — | KEEP | High | node:crypto, node:fs/promises, node:path, ./git.mjs
git.mjs | source-control/git.mjs | git, stop, collect, filePath | — | KEEP | High | node:child_process, node:fs/promises, node:fs, node:path
github.mjs | source-control/github.mjs | GitHubError, github, pages, repository | — | KEEP | High | ../platform/sqlite.mjs, ../editor/store.mjs, ./clone.mjs, ./publish.mjs
publish.mjs | source-control/publish.mjs | scanPatch, publishPreview, scanOutgoing | — | KEEP | High | node:crypto, ./git.mjs
routes.mjs | source-control/routes.mjs | sourceControlRoutes, handle | — | KEEP | High | ../platform/http.mjs
AppProviders.js | src/app/AppProviders.js | AppProviders | — | KEEP | Medium | ../services/api/request.js, ../services/auth/localSession.js, ../services/persistence/browserStorage.js
AppRouter.js | src/app/AppRouter.js | resolveRoute, navRoute | — | KEEP | Medium | —
AppShell.js | src/app/AppShell.js | mountAppShell, paint | — | KEEP | Medium | ../components/navigation/CommandPalette.js, ../components/workspace/StatusBar.js
Dashboard.js | src/components/dashboard/Dashboard.js | widget, iconLink, detailsDialog, mountDashboard | app.js lifecycle actions (partial) | KEEP | Medium | ../../app/AppProviders.js, ../ui/elements.js, ../../features/projects/projects.js, ../../features/github/repositories.js
CommandPalette.js | src/components/navigation/CommandPalette.js | mountCommandPalette, renderFilters, markActive, render | — | KEEP | Medium | ../../app/AppProviders.js, ../../services/api/search.js, ../ui/elements.js, ./commands.js
commands.js | src/components/navigation/commands.js | createCommandRegistry, register, rankCommands | — | KEEP | Medium | ../../features/github/repositories.js, ../settings/destinations.js
destinations.js | src/components/settings/destinations.js | destinations | — | KEEP | Medium | —
elements.js | src/components/ui/elements.js | element, link, button, glyph | — | KEEP | Medium | —
StatusBar.js | src/components/workspace/StatusBar.js | mountStatusBar, model, runtime, jobs | — | KEEP | Medium | ../../app/AppProviders.js, ../../features/runtime/runtime.js
agents.js | src/features/agents/agents.js | agents | — | KEEP | Medium | —
health.js | src/features/diagnostics/health.js | health | — | KEEP | Medium | —
fileRoute.js | src/features/editor/fileRoute.js | fileRoute | — | KEEP | Medium | —
repositories.js | src/features/github/repositories.js | githubUrl | — | KEEP | Medium | —
usage.js | src/features/models/usage.js | usage | — | KEEP | Medium | —
NotificationCenter.js | src/features/notifications/NotificationCenter.js | mountNotificationCenter, showCount, readList, mutate | — | KEEP | Medium | ../../app/AppProviders.js, ../../components/ui/elements.js, ./catalog.js
catalog.js | src/features/notifications/catalog.js | catalog | — | KEEP | Medium | —
SetupWizard.js | src/features/onboarding/SetupWizard.js | select, mountSetupWizard, change, perform | — | KEEP | Medium | ../../app/AppProviders.js, ../../components/ui/elements.js, /appearance.js
projects.js | src/features/projects/projects.js | projects | — | KEEP | Medium | ../../app/AppProviders.js
runtime.js | src/features/runtime/runtime.js | runtime | — | KEEP | Medium | ../../app/AppProviders.js
WorkspaceProfiles.js | src/features/workspace/WorkspaceProfiles.js | createProfileController, set, refresh, apply | — | KEEP | Medium | ../../app/AppProviders.js, ../../components/ui/elements.js
profiles.js | src/features/workspace/profiles.js | normalizeLayout, profile | — | KEEP | Medium | —
dashboard.mjs | src/services/api/dashboard.mjs | summarize, group, jobStatus, studioDashboard | — | KEEP | Medium | ../../../platform/http.mjs, ../workspace/search.mjs, ../../app/AppRouter.js
request.js | src/services/api/request.js | request | — | KEEP | Medium | —
search.js | src/services/api/search.js | searchWorkspace | — | KEEP | Medium | ../auth/localSession.js
localSession.js | src/services/auth/localSession.js | withLocalSession | — | KEEP | Medium | ../api/request.js
browserStorage.js | src/services/persistence/browserStorage.js | browserStorage | — | KEEP | Medium | —
notifications.mjs | src/services/workspace/notifications.mjs | createNotifications, updatePreferences, prune, broadcast | — | KEEP | Medium | node:crypto, node:sqlite, ../../../platform/sqlite.mjs, ../../../platform/http.mjs
routes.mjs | src/services/workspace/routes.mjs | workspaceRoutes, setup, handle | — | KEEP | Medium | ../../../platform/http.mjs, ../../app/AppRouter.js
search-routes.mjs | src/services/workspace/search-routes.mjs | searchRoutes | — | KEEP | Medium | ../../../platform/http.mjs
search.mjs | src/services/workspace/search.mjs | createSearchService, search, add | — | KEEP | Medium | ../../../editor/validation.mjs, ../../features/editor/fileRoute.js
settings.mjs | src/services/workspace/settings.mjs | workspaceSettings, mutate, saveOnboarding | — | KEEP | Medium | node:crypto, ../../../platform/http.mjs, ../../features/workspace/profiles.js
studio.css | src/styles/globals/studio.css | Presentation | — | REFACTOR | Medium | —
studio.css | src/styles/themes/studio.css | Presentation | — | REFACTOR | Medium | —
index.css | src/styles/tokens/index.css | Presentation | — | KEEP | Medium | —
studio.test.mjs | studio.test.mjs | studio | — | KEEP | Low | node:assert/strict, node:fs/promises, node:os, node:path
technical.test.mjs | technical.test.mjs | workspace, Page | — | KEEP | Low | node:assert/strict, node:fs/promises, node:os, node:path
api-client.mjs | technical/api-client.mjs | address, authProfile, label, cleanHeader | — | KEEP | High | node:http, node:https, ./network.mjs
architecture.mjs | technical/architecture.mjs | literal, name, routePath, json | — | KEEP | High | acorn, acorn-walk, yaml, esbuild
database.mjs | technical/database.mjs | databaseProfile, dbBinding, localFile, sqliteOperation | — | KEEP | High | node:child_process, node:fs/promises, node:net, node:tls
network.mjs | technical/network.mjs | publicIPv4, hostName, resolveHost | — | KEEP | High | node:dns/promises, node:net
routes.mjs | technical/routes.mjs | syncSafe, technicalRoutes, bounded, inspectSource | — | KEEP | High | ../platform/http.mjs, ../source-control/publish.mjs, ../quality/diagnostics.mjs, ./api-client.mjs
sql.mjs | technical/sql.mjs | classifySql, serializeRows | — | KEEP | High | —
sqlite-worker.mjs | technical/sqlite-worker.mjs | sqlite-worker | — | KEEP | High | node:sqlite, ./sql.mjs
store.mjs | technical/store.mjs | createTechnicalStore, mask, seal, unseal | — | KEEP | High | node:crypto, node:sqlite, ../platform/sqlite.mjs
workflows.test.mjs | workflows.test.mjs | fixture, start, wait, Element | — | KEEP | Low | node:test, node:assert/strict, node:fs, node:path
deploy.mjs | workflows/deploy.mjs | artifact, docker, localDocker, targets | — | KEEP | High | node:crypto, node:child_process, node:util, node:fs/promises
registry.mjs | workflows/registry.mjs | registerTool, extensions, change, authorize | — | KEEP | High | ../prototype.mjs, ../orchestration/contracts.mjs
store.mjs | workflows/store.mjs | validate, visit, createWorkflows, finish | — | KEEP | High | node:sqlite, node:crypto, ../platform/sqlite.mjs, ../orchestration/contracts.mjs

## Findings by responsibility

The 117 JavaScript, HTML and CSS files scanned at baseline had distinct whole-file contents. Function-level comparison identified these overlaps. The matrix lists representative entry points and dependencies, not every function call.

| Component | Location | Purpose | Duplicate of | Recommended action | Risk | Dependencies |
|---|---|---|---|---|---|---|
| node, make | app, application-editor, settings, quality, orchestration, technical | DOM construction | elements.element | MERGE | Low | DOM |
| button | editor, quality, orchestration, technical | Pass control to callback | other local factories | MERGE | Medium | Preserve callback argument |
| Quick Actions | Dashboard | Create, clone, edit, test and deploy | hero and navigation | MERGE | Low | route handlers |
| detailsDialog | Dashboard | Confirmation with validation | projectDialog | MERGE | Medium | form submit, cancellation |
| fileEdits | app.js | Tab-only scratch edits | writable document map | REMOVE | High | move draft download to editor first |
| Original release | app.js | Inspect generated files and plan | partial editor overlap | KEEP | Medium | release API and ZIP |
| AI edit form | application-editor | Consented file changes | repeated proposal controls | REFACTOR | High | proposal scope, history |
| Source control | github.js | Local index and remote actions | partial Settings GitHub overlap | KEEP | High | Git lock and OAuth |
| Testing and orchestration | quality, orchestration | Task runners and approvals | distinct from generation | MOVE TO ADVANCED | High | run IDs, cancellation |
| Session startup | app.js, localSession.js | Initialize profile and alerts | parallel unauthorized probes | REFACTOR | High | cookie and password policy |
| Provider and diagnostics clients | settings, technical, quality | Different error formats and deadlines | shared request utility in part | INVESTIGATE | High | streams and long-running work |

The server routes configuration, releases, GitHub, editor, workspace, diagnostics and command APIs to service modules. SQLite stores retain history and configuration. Filesystem working trees and original release assets have different ownership. Model routing, bounded retries, approval checks, Docker builds and backend services remain in place. No schema or dependency changes were needed. No evidence supports removing the SQL drivers, parser, formatter, telemetry or workflow dependencies. Special-purpose HTTP clients, legacy CSS and global lifecycle listeners remain candidates for deeper profiling.
