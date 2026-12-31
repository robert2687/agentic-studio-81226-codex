# Local MCP integration

## MCP Manager

Open Settings → Advanced → MCP Manager or use `#settings/mcp` on local Studio. Enable MCP and time, save, then test the Gateway. The test checks UTC time only. Discovered tools reflect successful connections during this session. Prisma deployments with a configured public hostname and mandatory Studio password use built-in MCP servers. Other remote and container deployments remain read-only. Remote deployments cannot invoke Docker.

### Hosted MCP on Prisma

Unlock Settings → MCP Manager. Enable MCP and time, save, then test the Gateway. Create an MCP-only agent before editing grants, or enable the MCP tool on an existing agent in Orchestration. Select allowed servers for the agent, save and choose an agent, tool and active project in Run MCP tool. Review pending requests in Orchestration.

Each call opens a separate SDK in-memory client/server pair with one allowlisted capability. No command, external endpoint, model or Docker access is required. The server returns UTC time, approved source text from the project editor, or an approved summary of document and assignment counts. File and memory operations require per-task approval. The existing session, role, project, time, concurrency, result size and audit controls apply.

Hosted grants default to disabled and are stored separately from local grants in the existing workspace database. Retention across deployments depends on persistent storage for the Studio data directory. Run `node scripts/check-prisma-mcp.mjs` to validate this workflow in a temporary project.

Expand an agent under Agent access to assign enabled servers. Configure agent opens the matching agent definition, where the agent and its MCP tool must also be enabled. File and temporary memory reads require a separate approval for every task. Follow Review approval to inspect the request in Orchestration. The manager refreshes activity every five seconds while visible and shows the latest 50 audit entries without source text.

Run `node scripts/check-mcp-manager.mjs` with Playwright Chromium or set `STUDIO_TEST_CHROMIUM` to a Chromium executable. Set `STUDIO_MCP_TEST=1` for the live Docker clock check.

## 0. Audit and scope

The Intel macOS checkout at f927544 used Node 22.23.4. Docker Desktop reported Engine 28.5.1 and MCP Toolkit v0.24.0. The CLI advertised stdio by default and optional TCP. Only stdio was exercised. The existing Git container was created with a read-only /workspace mount. This can still disclose ignored files and previous commits. Studio never attaches it.

The repository already had project validation, task scheduling, per-agent tools, human approval, event history and Settings storage. No MCP client was found. The existing Compose container has no Docker socket. Run the Node process locally for MCP. Keep the hosted and containerized versions disabled.

## 1. Connection

mcp/client.mjs uses the official SDK and Ajv. A lazy gateway selects time only. Concurrent time calls use separate sessions. Agent calls wait for capacity within their task timeout and recheck permissions before starting. Settings probes fail fast when busy. MCP capabilities govern resource and prompt listing. Tool parameters are validated against the discovered input schema. There is no automatic call retry. A later request can reconnect. The idle grace period is one minute. Results are limited to 8,000 characters after decoding. The SDK can still buffer larger messages before truncation.

## 2. Agent permission matrix

mcp/router.mjs checks current agent grants and the user-selected project. orchestration/contracts.mjs, tools.mjs and store.mjs integrate the existing runner. All grants are initially off.

| Routing role | Eligible after grant | Additional approval |
|---|---|---|
| Planning, research | UTC time, isolated memory read | Memory |
| Coding, design, review, testing | UTC time, one source read | Source |
| Deployment | UTC time | None |

There is no autonomous model tool loop. The task author selects a fixed operation. MCP results cannot flow directly into model handoffs. Architecture, documentation and debugging have no distinct existing routing role. No new agents are created.

## 3. Security

Dedicated memory and filesystem containers use pinned local images, no network, dropped capabilities, bounded CPU, RAM and process counts. Only a selected text copy can be mounted. The file is read through the editor after approval. Approval covers the path, not a byte hash. Memory is disposable and begins empty. Detection of sensitive text is heuristic. Never select files containing secrets. Diagnostics and the last 50 execution summaries exclude raw arguments and results. The orchestration database holds the approved input and bounded tool text.

Git, GitHub, Playwright, DockerHub, DuckDuckGo, fetch, Grafana, Kubernetes, MarkItDown, gateway management and Sentry remain denied for agents. The installed global catalog alone cannot establish project isolation or outbound authorization. Changes, external transfers and publishing are unsupported via MCP. Existing non-MCP workflows retain their own policies.

## 4. Setup

Run npm ci with Node 22 and start Docker Desktop. Verify docker mcp version, docker mcp gateway run --help and docker mcp server ls. Start Studio with node server.mjs. In Settings → Advanced → MCP, enable time and save. Test Gateway. Assign the eligible service to an agent and enable MCP tool in that agent's editor. Allow 90–120 seconds for cold Docker starts in both timeout settings. In Orchestration select a project and MCP tool. Review pending tasks there. public/settings.js and public/orchestration.js provide the controls. server.mjs and settings/routes.mjs use the existing authenticated Settings API.

## 5–7. Tests and operations

Run npm test for local tests, including mcp.test.mjs and orchestration.test.mjs. Run STUDIO_MCP_TEST=1 node --test mcp-docker.test.mjs for Docker integration tests. These use installed images and disposable data. The in-memory SDK test is a fixture. The real gateway test calls UTC. The isolated Git test creates a temporary repository and checks status and history. These tests do not establish end-to-end coverage of model-driven workflows.

If unavailable, verify Docker context, local image digests, permissions and deadlines. Do not mount Docker's socket or a home directory to work around failures. To roll back, disable MCP, let active jobs finish, remove agent grants, stop Studio, then switch to main and run npm ci. Preserve .studio-data. Older versions do not recognize stored MCP task types. No schema migration is required.

## Verification record

| Phase | Checks and files | Outcome |
|---|---|---|
| 0 | docker mcp version, docker mcp gateway run --help, docker mcp server ls, docker inspect, git grep | 14 servers registered. The pre-existing Git mount was inspected only. |
| 1 | package.json, package-lock.json and mcp/client.mjs. SDK 1.32.3. Gateway dry run and real stdio UTC call | Passed after allowing a longer Docker cold start. |
| 2 | orchestration.test.mjs and scripts/check-mcp-agent.mjs | Agent approval and rejection passed. A real reviewer read a disposable file and execution history matched. |
| 3 | mcp.test.mjs and mcp-docker.test.mjs | Path and argument checks, unauthorized requests, schema rejection, time, isolated filesystem allow and deny, memory read, fixture Git status and log passed. |
| 4 | public/settings.js, public/orchestration.js, settings/routes.mjs | Integrated existing UI and approval queue. The Docker reviewer check bypasses UI and exercises the server-side scheduler. |
| 5 | npm test | 128 passed, 0 failed, five Docker checks skipped by opt-in gate. Each was run separately with the gate enabled. |
| 6 | Gateway reuse and idle timeout, per-call isolated containers | No matching running test containers at inspection. No long-duration load test. |
| 7 | node scripts/check-foundation.mjs | Passed on disposable Studio data, including restart, built-in generation and editor persistence. |

Playwright MCP required JSON Schema 2020-12 and an increased timeout. Navigation to about:blank passed in the isolated container. This verifies browser startup only. It does not validate arbitrary applications. Browser regression command on this Mac uses STUDIO_TEST_CHROMIUM pointing to the Microsoft Edge executable because Playwright Chromium was absent.

Open checks include a full planner to developer to tester to reviewer run, real external provider calls, gateway disconnect during active tasks, adversarial result testing, per-project long-lived memory, and a complete security review. No external service credentials are required by the enabled operations.

The Edge regression passed after serving a 204 for the optional favicon request. It covered editor history, save, undo and redo, export, reload, Settings navigation, Trash and restore, and cancellation.
