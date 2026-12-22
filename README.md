# Agentic Studio

Agentic Studio generates runnable web projects from a brief. Select **Full-stack app** for a single-user workspace with a responsive frontend, a JSON records API, and SQLite storage. Select **Static prototype** for a tracker, calculator, length converter, or landing page.

## Run locally

Requires Node.js 22.15 or later and Git for project editing.

```sh
npm ci
npm start
```

Open http://127.0.0.1:4173. Use **Use example** to start with a tracker brief. Run logs and releases are saved in `.studio-data/`. The [2.0 architecture inventory and foundation plan](docs/agentic-studio-2.0.md) covers module boundaries, migrations, and local verification.

### Verify an upgrade

Run `npm run check` with local loopback access. It runs the test suite, then starts disposable Studio instances for the foundation and Command Center checks. The foundation check deliberately creates one invalid run. An “Invalid run identifier or creation time” message for that fixture is expected on each startup.

Before upgrading a populated installation, stop Studio, back up the entire data directory, and rehearse the upgrade with a disposable copy. Verify that existing releases and editable projects reopen. Keep the original data and matching application version together for rollback.

The current Wrangler configuration serves only `public/`. It omits the modules under `/src/` and the Node API. Use `npm start` for the complete local application. A hosted version needs a backend with persistent storage and Git support, plus a review of local session assumptions before network exposure.

## Studio dashboard

Open Home for the project catalog, recent activity, project checks, and recorded AI usage. Use **Cmd+K** or **Ctrl+K** to find projects, files, agents, and commands. The [3.0 workspace guide](docs/studio-3-shell.md) describes the source modules, APIs, and verification.

## Intelligent workspace

Use the command palette, notification bell, workspace profiles, and Setup Wizard to navigate and configure Studio. The [Intelligent Workspace guide](docs/intelligent-workspace.md) documents shortcuts, settings, persistence, and verification.

## Customize the workspace

Use the bottom dock to open minimized panels or switch between Standard, Developer, AI Focus, Preview Focus, Compact, and Custom. Drag a panel edge to resize it. Float a panel from its title bar, then drag the title bar to move it. Arrow keys move a focused floating title bar or resize a focused handle. Maximize returns the panel to its previous position when restored.

In **Settings → Workspace & Windows**, adjust scale, density, panel resizing, floating, edge snapping, and layout storage. Layout preferences are saved in the current browser. **Reset Workspace Layout** restores the default layout.

The AI build assistant accepts prompts and build inputs. The bottom terminal shows build activity. Code editor changes stay in the current tab and can be downloaded one file at a time; the verified preview and project ZIP use the original build.

## Edit an application

Open **Projects → Edit Application** beside a released build, or select an imported project from Projects or Source Control. Studio opens a persistent Git working copy. A build’s original release, preview, and ZIP remain available from its run.

- Use **Visual Editor** to select HTML elements from the preview or component outline. Change text, inline styles, order, and supported component types, then select **Save**. Use **Code Editor** for framework components and nested markup.
- **Code Editor** supports file tabs, find and replace, syntax coloring, formatting, validation, and an unsaved diff. Press **Control+Space** for suggestions, or **Command+S** on macOS and **Ctrl+S** on other systems to save.
- In **AI Editor**, choose a configured model and explicitly approve sharing selected saved files. Studio validates targeted replacements, then shows the proposed diffs for a separate approval before saving them.
- Use **Versions** for source snapshots and comparisons. **Undo** and **Redo** apply to saved editor changes. **Save As** copies saved files to a separate local working tree. Git history, remotes, and installed packages stay with the original project.
- **Live Preview** runs in a sandboxed browser frame. It supports HTML with local CSS and browser JavaScript, and can compile relative JavaScript and TypeScript module imports. Project servers, package-based builds, and external services require a separate runtime. Generated SQLite apps use their existing in-browser preview mode.

The editor shares files with **Source Control**. Commit, branch, and explicitly approve pushes there. Connected projects can open their pull requests from the editor.

### Isolated Vite preview

For an imported Vite project with a standalone npm lockfile, open **Live Preview** and choose **Build Vite Preview**. Studio uses the saved files and a local Docker `node:22-bookworm-slim` image. Dependency installation uses the npm registry with lifecycle scripts disabled. The Vite build runs offline, and the resulting static files open in the sandboxed editor frame. Runtime network requests and host credentials are unavailable. Rebuild to include saved changes.

## Agent Orchestration Center

Open **Orchestration → Agents** to create a custom agent or start from one of the eight role templates. Choose a model from the registry or use the selected role’s Settings route. Set the fallback, timeout, model output limit, and permitted tools.

In **New run**, add independent tasks for parallel execution or add dependencies for sequential execution. A dependent task can run after success, failure, or either outcome. Model tasks can retry within the agent’s attempt limit. Each model task requires authorization to send its task instructions. Results move between agents only when handoff is selected and both agents have the corresponding context permissions. Source reads target one explicit working-copy file.

Use **Execution History** to inspect inputs, monitor attempts, approve or reject gated work, cancel a run, and open the resulting release. Generation tasks always wait for approval and use Studio’s existing built-in generator. Project inspection, source reads, and saved-release checks use their current services. Publishing and credential changes remain interactive in GitHub and Settings. Deployment execution and arbitrary commands are outside the tool catalog.

The local `agents.sqlite` database preserves definitions, runs, tasks, decisions, and measured model usage. On restart, queued tasks and approval gates are retained. Interrupted running tasks are recorded as failed so Studio cannot accidentally repeat side effects. Token counts are provider-reported and estimated costs depend on configured model prices.

## Technical Studio

Open **Technical Studio** to explore source-backed project architecture, inspect and query SQLite, PostgreSQL, or MySQL, build API requests, and review AI suggestions. The [Technical Studio guide](docs/technical-studio.md) covers connection profiles, permissions, and supported formats.

## Testing and Debugging

Open **Testing & Debugging** to run isolated project tests, inspect diagnostic events, generate test proposals, and approve fixes with a pre-change snapshot. The [Testing and Debugging guide](docs/testing-and-debugging.md) documents the Docker runtimes, test discovery, browser manifests, and approval flow.

## GitHub and source control

### Clone a repository

Select **Clone GitHub Repository** from Home, Project Explorer, New Project, or Settings → Integrations → GitHub. Enter a GitHub HTTPS or SSH-form repository address. Studio uses Git over HTTPS for both address formats. For private repositories, select a connected GitHub account with read access. Studio supplies the stored credential to Git for that repository.

**Full Clone** retains history and fetches branches. **Shallow Clone** downloads one commit of the selected or default branch. **Specific Branch** fetches the selected branch and its history. Studio displays Git progress and lets you cancel during transfer or checkout. When the clone is ready, use **Open Project** or find it in Project Explorer.

Clones go in Studio's managed `git-projects` directory. Each clone has a 180-second Git deadline, a 256 MiB or 40,000-file checkout limit, and a monitored 512 MiB disk limit. Studio does not initialize submodules, download Git LFS objects, or run project build scripts during cloning. [Git clone options](https://git-scm.com/docs/git-clone)


1. Open **Settings → GitHub Integration** to connect an account, synchronize repositories, or import a public repository by its `owner/repository` name.
2. Open **Source Control** from the workspace dock. Track a released build to create a local repository, or select an imported project. Edit working files, stage changes, inspect a diff, and commit.
3. Connect the project to a repository before fetching, pulling, or pushing. Studio requires a clean working tree before pull, switch, or merge. Pull is fast-forward only. A merge can be reviewed and then committed separately. All pushes require confirmation.

GitHub App authentication is preferred. Set `STUDIO_GITHUB_CLIENT_ID`, `STUDIO_GITHUB_CLIENT_SECRET`, and `STUDIO_GITHUB_CALLBACK_URL` on the Studio server. Register the exact callback URL with the app, for example `http://127.0.0.1:4173/api/github/oauth/callback`. Install the app on the target repositories. Grant Metadata read permission for discovery and Contents write permission for pushes. Repository creation needs a corresponding creation or administration permission. See the [GitHub App authorization guide](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app).

Set the same `STUDIO_CREDENTIAL_KEY` used for model credentials before connecting GitHub. A repository-scoped GitHub personal access token is also supported. Studio stores encrypted GitHub credentials in `.studio-data/github.sqlite` and working copies in `.studio-data/git-projects/`. Disconnecting an account removes its saved credential from Studio. GitHub authorization can also be revoked through GitHub’s account settings.

Importing a repository creates a separate Git working copy. To attach a released build to an existing repository, imported files are kept intact. Copying generated files is available when the working tree is empty. Source control edits are separate from the verified release and its preview. Studio does not run code or hooks from imported repositories.

The commit dialog can suggest a message from staged file names. If a configured AI model is selected in the build form, the optional AI suggestion sends only staged paths and status codes to that provider.

The publishing dialog shows the selected repository, destination branch, staged diff, and potential secret findings before submitting an approved commit and push. The scan checks common credential patterns in text and known sensitive filenames. It also checks outgoing history before publishing. A rejected push leaves any new local commit available to inspect and retry. The **Pull Requests** and **GitHub Actions** tabs use the permissions granted by the account and App installation. Enable Pull requests write access for creating or reviewing pull requests and Actions read access for monitoring runs.

## Settings and Configuration Center

Open **Settings** to add providers, register model identifiers, assign agent routes, and review usage. The build form can select the built-in generator, a saved model, or agent-specific routing. Agent routing uses research and design responses as planning context. Coding, review, and testing agents supply advice while Studio's renderer and validation checks remain responsible for the delivered app.

Use Settings search to jump to controls. Appearance and workspace preferences stay in the current browser. **Data & Backup** exports configuration without saved credentials. A restore imports new provider and model records, remaps their routes, and applies the saved defaults. **Diagnostics** checks SQLite integrity and shows a recent audit trail. **Automation** exposes checks for existing runs and manual GitHub workflows. Deployment agents can provide release guidance; hosted deployment is not configured in Studio.

Supported adapters are OpenAI, Anthropic, Gemini, Azure OpenAI v1, OpenRouter, Ollama, and local or custom OpenAI-compatible servers. Configure Azure with a resource base URL ending in `/openai/v1`. Local servers use `localhost` or `127.0.0.1`; cloud endpoints require public HTTPS. The model endpoint override must share the provider's origin.

Set `STUDIO_CREDENTIAL_KEY` to a base64-encoded random 32-byte key supplied through your environment or secret manager. OpenSSL can generate a key with `openssl rand -base64 32`. Keep the same key across restarts and keep a backup. Set `STUDIO_SETTINGS_PASSWORD` to require a password in addition to loopback access. The settings database is `.studio-data/settings.sqlite`. Its first-start migration creates configuration, encrypted credentials, and usage tables. Application exports do not include these files.

Provider tests query the model catalog. Model tests make a short completion or embedding request and can incur a charge. Choose model capabilities based on provider documentation. Global, provider, model, and agent parameters apply in that order. Provider streaming responses are assembled on the server before Studio consumes the result. Tool and function support are recorded as model capabilities; Studio does not dispatch model tools.

The usage dashboard reports actual requests and provider-reported token counts for saved configurations. Cost estimates come from the configured USD prices. Optional budget enforcement reserves an estimated request cost before sending text requests. Provider billing may differ from the local estimates. Date ranges and daily budget boundaries use UTC.

For existing environment-based routes, `OPENAI_API_KEY` with `OPENAI_MODEL` and `OLLAMA_MODEL` are still accepted. Set `OPENAI_VISION=1` or `OLLAMA_VISION=1` for image-capable models. Use a saved configuration to track usage and apply budgets to that provider.

You can upload supported text and source files or provide a public GitHub repository URL to use its README as context. With a model selected, Studio sends the relevant brief and attachments to that model provider.

## Generate and run a full-stack app

1. Choose **Full-stack app**, enter a brief, and select **Start run**. Try “Build an inventory manager for tracking products, stock, and suppliers.”
2. Use **Live preview** to try adding, editing, finding, and deleting records. Preview data lasts until the preview closes.
3. Choose **Download ZIP** and extract the project. Run `npm start` in the extracted folder and open http://127.0.0.1:3000. Your records are stored in the project's `app.sqlite`.

The built-in generator covers common workflows such as inventory, contacts, bookings, books, expenses, and tasks. A configured model can design custom collections and fields. You can also attach an `app-schema.json` file with your own schema. A schema attachment takes precedence over model planning for full-stack builds.

```json
{
  "title": "Equipment Register",
  "summary": "Track equipment and inspection dates.",
  "resources": [
    {
      "id": "equipment",
      "label": "Equipment",
      "fields": [
        {"id": "name", "label": "Asset name", "type": "text", "required": true},
        {"id": "inspection", "label": "Next inspection", "type": "date"},
        {"id": "status", "label": "Status", "type": "select", "options": ["In use", "Retired"]}
      ]
    }
  ]
}
```

A schema supports up to six collections and nine fields per collection. Field types are `text`, `multiline`, `number`, `date`, and `select`. IDs use lowercase letters, digits, and hyphens and begin with a letter.

## Runtime and release scope

The studio checks source files and runs SQLite create, read, update, and delete checks for full-stack collections. Generated apps use a trusted Node.js runtime and model output is limited to structured schemas. Planning Only returns the application plan. Static previews run in an isolated browser frame. Visual inspection is manual.

Full-stack exports listen on the loopback interface and are designed for one user. Team access, authentication, payment services, mobile packages, and hosted deployments require separate implementation. The release screen provides source inspection, ZIP export, and local startup instructions.

```sh
npm test
```

### Prompt library and project knowledge

Open **Prompt library** (`/#library`) using your local Settings session. Studio stores the registry, document index, assignments and test history in `library.sqlite` under the Studio data directory. This is local single-user storage. Anyone authorized for that Studio session can access its working projects. Keep sensitive information out of templates, variable values, documents and saved responses.

1. In **Prompts**, create a template or copy a built-in file. Use `{{task_description}}` and other required placeholders. **Versions** compares content and restores any prior revision as a new version.
2. Select an existing working project. In **Knowledge**, paste a document and supply a citation. Search uses SQLite FTS5 prefix matching across titles and text. Search results do not automatically enter model requests.
3. Create a model agent in **Agent Orchestration** and enable receiving context if needed. In **Assignments**, choose instructions and explicitly select documents. Preview the context before saving. The knowledge budget estimates one token per serialized UTF-8 byte and excludes other prompt text, handoffs and output. Oversized selections block submission. Actual usage comes from provider responses.
4. Choose the same project on a model task. Global assignments apply only to unscoped tasks. Project assignments pin revisions until resaved. A changed assignment requires a queued task to be resubmitted. Project knowledge cannot be handed off to another project or a global model task. Assignments apply to orchestration model tasks. Built-in generation remains separate.
5. The agent supplies its role, task description and resolved model name. The selected project supplies its name. Enter other variables such as `selected_files` as text. No project files are read implicitly. **Test lab** runs the selected template independently of assignments. Confirm the selected models and documents before dispatch. The comparison shows the last 30 trials in the selected scope filtered by prompt. The optional phrase check is case-sensitive and deterministic. Missing provider counts and unpriced costs are shown as unknown.

Deletion removes an item from the active registry and search index. Historical revisions and test records remain on disk.

### Workflows, extensions and deployment

Open **Workflows** (`/#workflows`) using your local Settings session. The initial workflow converts “Hello Studio” to uppercase. Select **Save & run** to inspect the result in Monitor. [Workflow and deployment guide](docs/workflows.md) covers branching, extension permissions, service configuration and approval.
