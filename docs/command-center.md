# Command Center

Open **Command Center** at `/#command`. Choose a working project or use the workspace view. **Refresh** takes another snapshot. The application version is the working copy's Git HEAD. Uncommitted projects have no commit version. A cached origin comparison cannot detect changes on GitHub until the next sync.

## Data and scope

- **Overview** connects to Orchestration, Workflows, the Testing Center, GitHub, the editor and project knowledge. Project activity uses explicit project or linked release IDs. Global workflow agents and unrelated model calls stay in the workspace view.
- **Health** runs build validation and tests against the linked Studio release. Working-copy test runs and runtime errors come from Testing & Debugging. Deployment status reflects the recorded workflow outcome. It is not a continuous availability probe.
- **Security** shows workspace credential configuration, agent permissions and approval policies. Local source checks inspect supported Git-listed text files within the existing 1,000-path and 24 MB snapshot limits. Pattern matches require review. The dependency check reviews the root npm manifest and lockfile. With separate confirmation the [npm bulk advisory service](https://docs.npmjs.com/cli/v11/commands/npm-audit/) receives eligible registry package names and versions. The [GitHub Dependabot integration](https://docs.github.com/en/rest/dependabot/alerts#list-dependabot-alerts-for-a-repository) reads up to 100 open alerts through the linked account. Scans are timestamped snapshots. A failed refresh does not erase the previous result.
- **Events** combines local OpenTelemetry HTTP spans with recent diagnostics, agent tasks, workflows, test runs, deployments and model calls. The tracer stores the method, allowlisted API namespace, project UUID where available, timestamp, status, duration and trace ID. It omits bodies, query strings, headers and credentials. No external collector is configured. Existing diagnostic messages use Studio's redaction rules. Do not enter credentials in project names or free text.
- **Usage** provides rolling 1, 7, 30 and 90 day filters. Missing token counts stay unknown. Reported totals are partial when providers omit counts. Cost is an estimate based on available pricing and may use size estimates. Alerts follow workspace budget settings. Old records without attribution stay unassigned. Calls to legacy environment-configured models carry no pricing.
- **Compare models** opens the scoped Prompt Library lab. Each comparison substitutes the same neutral value for the model name. Providers may have different model settings. Evaluation uses deterministic substring, exclusion, exact match or JSON parsing checks. Model responses remain generated text.

## API and storage

All Command Center operations use JSON `POST /api/command` with the existing Studio session. Set `STUDIO_SETTINGS_PASSWORD` to require a password. Without it, local users can obtain a session. Project filters are scope selectors within one Studio workspace. They do not provide separate user accounts or tenant isolation.

| Action | Additional fields |
| --- | --- |
| `overview` | Optional `project`, `days`, `model`, `actor` |
| `scan` | Working `project` UUID |
| `health` | Working `project` UUID with a linked release |
| `github`, `npm` | Working `project` UUID and `confirm: true` |

`POST /api/library` with action `test` accepts `criterion` of `contains`, `excludes`, `equals` or `json`. Pass a common comparison ID and the same template version, inputs and document revisions for each candidate.

Settings schema v3 adds `usage_context` alongside the existing append-only usage ledger. Its project, release and agent references are written in the same transaction. The original nine-column usage insert remains valid. Command schema v1 in `command.sqlite` stores the latest checks per project and roughly 5,000 local HTTP spans. Run a single Studio server per data directory.

## Verification

Run `npm test`, `node scripts/check-foundation.mjs` and `node scripts/check-command.mjs`. The latter two use temporary local servers and a loopback model fixture. The foundation script optionally accepts a Studio data directory to check migration against a temporary copy.

## Files in this phase

| Area | Paths |
| --- | --- |
| Dashboard and navigation | `public/command.js`, `public/app.js`, `public/index.html`, `public/styles.css`, `public/library.js` |
| Backend and diagnostics | `platform/command.mjs`, `platform/audit.mjs`, `server.mjs`, `settings/store.mjs`, `source-control/github.mjs` |
| Usage and activity sources | `editor/store.mjs`, `engine.mjs`, `library.mjs`, `orchestration/store.mjs`, `orchestration/tools.mjs`, `technical/routes.mjs`, `workflows/store.mjs` |
| Tests and verification | `command.test.mjs`, `source-control.test.mjs`, `scripts/check-command.mjs`, `scripts/check-foundation.mjs` |
| Dependencies and guide | `package.json`, `package-lock.json`, `docs/command-center.md` |
