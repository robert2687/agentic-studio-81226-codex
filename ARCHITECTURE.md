# Studio architecture

## Before

The Node server served a hash-routed JavaScript shell, lazy feature panels and a separate dashboard. The shell mixed primary destinations with specialist tools. A generated-source textarea stored edits in a transient map independent of the application editor. The dashboard and project explorer maintained separate confirmation forms. Profiles and notifications could both try protected routes before session initialization.

## After

- AppRouter resolves existing URLs. primarySection maps them to Home, Projects, Studio, Automation or Settings. The palette and deep links still dispatch the underlying routes.
- AppShell owns search and mobile navigation. The interface preference changes presentation without replacing the editor, form or agent state. Workspace continues to own panel sizes, docking, floating and profiles.
- Shared DOM helpers and a project dialog serve the dashboard and legacy views. The projects feature owns collection filtering and the existing update endpoint. Trash retains its separate API and confirmations.
- The release viewer serves original artifacts. Edit in Studio passes the run ID and file to the persistent editor. Code, visual changes and AI proposals target that working copy. Original ZIP files remain immutable. Preview displays saved files. Changes require Save or approval. Vite builds retain explicit confirmation.
- The editor creates the assistant form on demand, keeps recent requests in memory for the current project and uses the existing proposal and approval API. Generation, debugging and agent execution retain their own backends and permission boundaries.
- Configuration adds a startLocalSession boolean. Only an unauthenticated, password-free instance requests the existing session endpoint at startup. The server still authorizes each protected request. No credentials enter the interface preference store.
- SQLite schemas, project directories, Git operations, provider adapters and execution policies are unchanged. Browser preferences hold mode and favorite flags by project ID. There is no migration or project conversion.

## Boundaries still present

Generation starts from a brief and editing starts from a working copy. Advanced tools open their existing pages. Specialized GitHub account and pull request management remain under Settings. The activity panel reads build events and does not provide a shell. Preview Stop removes the iframe and does not stop an external project server.
