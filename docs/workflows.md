# Studio workflows

## Builder and Monitor

Each workflow has one manual trigger. Select a node in the diagram to edit its input, name, timeout or retries. **Add after selected** connects a new child. Select the same parent again to create parallel siblings. Edit incoming connections on a child to disconnect, connect or change branch behavior. **Duplicate** saves a separate copy of the current draft. Saves check the version to prevent stale overwrites.

- **Condition** checks for a case-sensitive substring. Set outgoing edges on the child to **yes** or **no**. A success edge accepts either result.
- **Data Transformation** supports uppercase, lowercase, trim and JSON formatting. Multiple inputs wait for all parents and combine matching results in connection order with newlines. A failed prerequisite blocks the join unless connected with a failure edge. Skipped conditional branches contribute no data.
- **Failure** edges receive error messages after retries. A failed node keeps its run marked failed even if its handler completes.
- **Approval** pauses its branch for review. Rejecting cancels the entire run. Other independent branches can run while a decision is pending.
- **AI Agent** uses an enabled orchestration model agent, its global prompt assignment and optional bundled input tool. Incoming content requires receiveContext. Outgoing connections require sendContext. **Model Invocation** uses a selected model directly. Review what the graph will send, including upstream GitHub or tool results. The model confirmation applies to retries.
- **Tool Execution** runs a release build check, review, documentation lookup or enabled extension. **Testing** runs the existing release checks. **GitHub Operation** lists recent Actions runs for a connected repository. **Deployment** uses a selected completed static release, independent of upstream text.

Monitor displays the selected run and refreshes while active. Durations include waiting time. Token counts are provider reports, and cost uses configured pricing. Missing measurements are unknown. Studio persists inputs, outputs, errors, approvals and usage locally in `workflows.sqlite`. Keep secrets out of graphs. One Studio process should own a data directory. After a restart, unfinished executions are marked interrupted without replaying side effects.

The engine limits each graph to 24 nodes and eight inputs per node. Four runs can be active with four concurrent nodes total. Each attempt has a 1–180 second timeout, with up to two retries. Approval waits are separate. Publication never retries automatically. A cancellation stops local dispatch and signals active calls. Check the provider before retrying an interrupted submission.

## Extension API v1

The registry in `workflows/registry.mjs` accepts trusted, bundled implementations only. No package upload, dynamic import or user code evaluation is available. Third-party code would require a separate isolation boundary.

- Register with `registerTool(registry, manifest, execute)`. A manifest includes `id`, `name`, `api: 1`, `version`, `authentication`, `permissions`, `capabilities`, `setting` and `initial`.
- The Studio session authenticates requests. The registry checks installation, version, enabled state and requested capability at invocation. An installation requires explicit review of all declared permissions and starts disabled. Reinstall after a version change.
- `workflow` exposes a tool node and `agent` enables preprocessing an agent's incoming text. With `input.read`, the synchronous handler receives `execute(inputText, configurationText)` and returns text. The configuration is a single string of up to 60 characters. No service credentials are passed to handlers.
- The `completed` event updates the local invocation counter when `usage.write` is granted. Removal deletes settings and counts. Stored workflows that reference unavailable extensions fail validation.

**Templates** creates editable local Git projects from four bundled static templates. Each declares files, required variables, compatibility and dependencies. Enter a name and description. No package installation or external publication occurs.

## Deployment center

Targets are configured by the server operator through environment variables at startup. Never put tokens in a workflow. Only configured adapters appear. Cloud credentials and endpoint access are checked by the service during use. Use least-privilege credentials and review the destination carefully.

Select **Prepare deployment** to validate a generated static prototype, run release tests, scan for credential patterns and unsafe markup, and assemble a standalone HTML file with inline CSS and JavaScript. Review the release preview, destination and artifact SHA-256 in Monitor. **Approve & deploy** authorizes that specific artifact and destination once. Studio repeats validation before sending it. A generic approval node cannot approve a deployment. This release path does not deploy full-stack builds or arbitrary working directories.

| Target | Server environment | Operation and verification |
| --- | --- | --- |
| Local Docker | `STUDIO_DOCKER_DEPLOY=1` | Requires a running local Unix socket at `/var/run/docker.sock` and a trusted local `nginx:alpine` image. Copies the HTML into a new resource-limited container, binds a random loopback port and verifies the returned HTML. Successful containers stay running. Use the container name in Monitor to stop and remove them when finished. |
| Azure Storage | `STUDIO_AZURE_BLOB_SAS_URL` | Supply an HTTPS blob URL for an intended file under `/$web/` with read and write SAS access. [Put Blob](https://learn.microsoft.com/en-us/rest/api/storageservices/put-blob) replaces the file. Studio reads it back and compares content. Configure static website hosting separately. |
| GitHub Actions | `STUDIO_ACTIONS_REPO`, `STUDIO_ACTIONS_WORKFLOW`, `STUDIO_ACTIONS_REF`, `STUDIO_ACTIONS_TOKEN` | Supply owner/repo, workflow filename, trusted ref and a token with Actions read/write. The [dispatch workflow](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event) must accept string inputs `html_base64` and `sha256`, verify the decoded bytes and perform its own deployment and health checks. Studio checks the returned run ID for success. |
| Vercel | `STUDIO_VERCEL_PROJECT`, `STUDIO_VERCEL_TOKEN` | Use a static project name in the token's default scope. Creates a [production deployment](https://vercel.com/docs/rest-api/deployments/create-a-new-deployment) with inline files and waits for READY. |
| Netlify | `STUDIO_NETLIFY_SITE`, `STUDIO_NETLIFY_TOKEN` | Sends a [ZIP deployment](https://docs.netlify.com/api-and-cli-guides/api-guides/get-started-with-api/) to the selected site and waits for ready. This replaces the site's published content. |
| Custom HTTPS | `STUDIO_CUSTOM_DEPLOY_URL`, `STUDIO_CUSTOM_DEPLOY_TOKEN` | Use a trusted HTTPS file URL without credentials or a query string. The service must accept a bearer-authenticated PUT of HTML followed by a GET that returns the same bytes. Redirects are rejected. |

For local Docker development, run `STUDIO_DOCKER_DEPLOY=1 PORT=4187 npm start` after Docker starts and the image is present. For all providers, check the service directly if verification times out. A submission may have succeeded before Studio lost contact.
