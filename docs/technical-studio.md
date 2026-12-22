# Technical Studio

Open **Technical Studio** from the sidebar or the Application Editor. Use the existing workspace controls to resize, collapse, or float the explorer, editor, and inspector. Studio remembers the panel layout and the selected project, database connection, environment, and API authentication profile. SQL and API tabs keep independent drafts while Studio is open.

## Architecture and API discovery

Select an existing project or open a working copy of a completed release. Browse project paths, follow links in the dependency and service graphs, and select elements to inspect their source. Studio statically checks JavaScript, TypeScript, JSX, npm manifests, Prisma schemas, SQL definitions, and OpenAPI JSON or YAML. The extractor recognizes literal routes in supported Express, Fastify, React Router and Studio-generated patterns. Runtime routes, dynamic imports, and mount prefixes that require executing the project may be absent. Paths from route definitions should be checked against the running server before use.

Choose **API discovery** and **Build Request** to copy a method and path into an API tab. Replace path parameters and verify the host and base path.

## Database

Create a PostgreSQL, MySQL, or SQLite profile in **Database**. Use **Test Connection**, then load the schema and select a table or view to examine its columns and declared foreign keys. For SQLite, create a managed database or import a copy of a database file up to 9 MB. Managed files live in the Studio data directory.

Read-only is the default. For PostgreSQL or MySQL, also use a database account with the minimum permissions that the project requires. Studio runs read queries with database read-only enforcement. A writable profile also requires approval for each supported write. The SQL editor supports one ordinary query or table/index statement at a time. **Migration history** shows successful schema changes performed through Studio. External migration tools maintain their own history.

## API requests and credentials

API tabs support GET, POST, PUT, PATCH, and DELETE. Headers and query parameters are JSON objects with string values. Enable JSON mode to validate and format request bodies. Interpolate non-secret environment values as `{{variable}}`. The response inspector presents status, headers, body, size, and timing for completed requests. Persisted history includes the method, origin, status, duration, and size.

Save Bearer, Basic, or API key credentials in an authentication profile bound to the exact API origin. Saving a credential requires the existing `STUDIO_CREDENTIAL_KEY`, a stable 32-byte key encoded as Base64. Studio stores credentials encrypted on the server and returns a saved/empty indicator to the browser. Connection profiles with a blank credential can use local services that do not require a credential. Public database and API endpoints require verified TLS. Explicit loopback addresses can use a local service. Private network and IPv6 destinations are outside the current connection policy. Studio requires confirmation before sending a request and displays redirects without following them.

## AI review

Select an enabled model and choose one of the architecture, dependency, refactoring, SQL, API contract, or API test tasks. Attach up to five source files, add relevant schema or architecture context, and review what will be shared before requesting advice. Studio displays suggestions for review. To run suggested SQL or an API request, copy it into the appropriate editor and use that editor’s confirmation workflow.
