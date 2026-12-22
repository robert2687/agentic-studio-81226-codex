# Testing and debugging

Open **Testing & Debugging** from the workspace sidebar or the Application Editor. Choose a working project or open a saved release as an editable working copy.

## Run tests

1. Check **Execution runtime**. The Node runner uses the local Docker image `node:22-bookworm-slim`. Browser tests use `agentic-studio-qa-browser:local` when available.
2. Select **Run All Tests** or check specific files and select **Run Selected Tests**. Confirm that Studio can execute those tests in the sandbox. **Stop Tests** cancels a queued run or stops its active sandbox.
3. Review the saved results, logs, failure stack, and measured coverage. Node coverage describes the loaded files in the Node suite. Browser manifests do not contribute coverage.

The Node runner discovers conventional `.test` and `.spec` JavaScript or TypeScript files and test-folder files. Directory or filename markers identify unit, integration, API, end-to-end, visual, or regression suites. Use the built-in Node 22 test framework. Test dependencies must be available to the isolated runtime, and tests that start a local service can communicate over the container's own loopback. Write test artifacts to `/tmp`. Studio does not execute package installation, package lifecycle scripts, or project-supplied Docker configuration.

The working tree is copied to a bounded, read-only snapshot. Hidden credentials, node_modules, Git metadata, symlinks, and oversized files are excluded. Containers have no external network, no host sockets, a read-only root filesystem, a non-root user, and time, process, memory, and CPU limits. If no required image is available, the run is marked **Blocked**. **Run Release Checks** separately invokes the built-in checks for a completed original release. [Docker container options](https://docs.docker.com/reference/cli/docker/container/create/) · [Docker’s none network driver](https://docs.docker.com/engine/network/drivers/none/)

## Browser suites

Install the Node image and optionally build the browser image:

```sh
docker pull node:22-bookworm-slim
docker build -f quality/Dockerfile.browser -t agentic-studio-qa-browser:local quality
```

The optional image pins Playwright and Chromium, while the Studio process keeps its existing dependencies. Chromium runs under the outer Docker sandbox. An administrator may select a different local image through `STUDIO_TEST_IMAGE` or `STUDIO_BROWSER_TEST_IMAGE`. The available images must be compatible with the supplied harness. [Playwright Docker documentation](https://playwright.dev/docs/docker)

An end-to-end manifest such as `test/e2e/checkout.e2e.json` runs actions on a static HTML entry served from the test snapshot:

```json
{
  "entry": "index.html",
  "viewport": { "width": 800, "height": 600 },
  "steps": [
    { "action": "fill", "selector": "#name", "value": "Test customer" },
    { "action": "click", "selector": "#save" },
    { "action": "text", "selector": "#status", "value": "Saved" }
  ]
}
```

Supported steps are `fill`, `click`, `visible`, and `text`. A `.visual.json` manifest also selects a checked-in PNG using `baseline`. Optional `tolerance` is the allowed fraction of differing pixels from 0 to 0.1. Use the same Chromium image and viewport when creating the baseline. A missing baseline or changed viewport fails the check. Browser packages, live external APIs, and arbitrary framework configurations are outside the supplied browser harness.

## Analyze and fix

1. In **AI Debugging**, inspect a sanitized build, preview, agent, frontend, backend, API, or test diagnostic.
2. Select relevant source files and authorize sharing those files and the diagnostic context with a configured model. Studio uses stack and file references to preselect candidates where possible.
3. Review the suggested root cause and file diffs. **Apply approved changes** verifies the working copy still matches, validates the proposal, and saves an Editor snapshot before writing. You can explicitly rerun the previous project test selection after applying.
4. Use **Generate Test** to propose a new test from requirements and selected components, API specifications, or source. Review and approve the generated file before including it in a test run.

Test runs, statuses, sanitized logs, and diagnostics are persisted in the local `quality.sqlite` database. A restart records interrupted runs rather than replaying untrusted code. AI proposals expire and are kept in process memory until approved.
