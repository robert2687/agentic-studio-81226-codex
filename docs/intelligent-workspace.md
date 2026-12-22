# Intelligent Workspace Experience

Agentic Studio continues to use browser ES modules, its local Node HTTP server, and the existing SQLite settings database. The workspace features extend existing build, test, orchestration, GitHub, model, and deployment services.

## Find and run commands

Open the command palette with **Cmd/Ctrl+K** or the global search button. **Cmd/Ctrl+Shift+P** shows command actions. Filter projects, files, repositories, agents, models, settings, and profiles. Use Up or Down to select a result, Enter to execute, and Escape to close.

Search covers active Studio projects, source files in a bounded working-project scan, linked repositories and repository names from the current GitHub synchronization session, configured agents, enabled models, and authorized commands. Recent command IDs stay in the browser. The palette stores no search query or private result contents there.

## Notifications

The top-bar bell displays unread events from real builds, tests, agents, GitHub operations, model and provider failures, deployments, and security checks. Open an event to inspect its details or follow its resource link. Mark one or all as read, or dismiss an item. The server persists event IDs, read states, and dismissals. A reconnecting server-sent event stream carries unread counts and invalidation signals. Notification contents are fetched separately through the authenticated API.

Open **Settings → Notifications** for categories, grouping, in-app delivery, optional browser delivery, Do Not Disturb, and retention. Browser alerts also require browser permission. Do Not Disturb suppresses browser alerts while preserving history. Security findings remain available through the existing report and audit surfaces. The notification feed carries fixed message templates and resource identifiers. Full logs, credentials, command text, and provider responses stay in their owning services.

## Workspace profiles

The workspace menu, command palette, and **Settings → Workspace & Windows** can activate a profile. Use **Cmd/Ctrl+Shift+1–7** for Standard, Developer, Debugging, Design, AI Orchestration, GitHub, and Focus Mode. The profile settings can create, rename, duplicate, delete, save, restore, and set a default profile. Existing browser-only named layouts remain usable.

Profiles store server-side panel geometry, visibility, window placement, density, scale, and editor tabs for the working project open when the profile was saved. Applying a profile keeps the current project open. Editor tabs apply only to the same project and retain tabs with unsaved edits. Studio clamps saved sizes both on input and when placing floating windows inside the viewport. The built-in profile cards include links to their related workflows.

## Setup Wizard

A new Studio workspace offers setup when Home opens. **Settings → General → Setup Wizard** reopens it. Skip optional steps, pause and resume, or restart the wizard. Restart resets progress while preserving the saved configuration.

GitHub authentication and API credential entry use the existing protected settings screens. The wizard can test a connected GitHub account or enabled model, save the default model, test the built-in runtime, apply workspace preferences, and link to real create, clone, and import flows. The optional first task reads a real working project with the built-in architecture extractor.

## API and storage

| Endpoint | Methods | Purpose |
| --- | --- | --- |
| `/api/search`, `/api/search/{projects,files,agents,models,repositories}` | GET | Search across resources or within a category. `/api/studio/search` remains compatible. |
| `/api/notifications` | GET | Paginated notifications and delivery preferences |
| `/api/notifications/unread-count` | GET | Current unread count |
| `/api/notifications/stream` | GET | Reconnecting count and change stream |
| `/api/notifications/:id/read` | PATCH | Mark a notification read |
| `/api/notifications/:id` | DELETE | Dismiss a notification |
| `/api/notifications/mark-all-read` | POST | Mark all visible notifications read |
| `/api/notifications/preferences` | GET, PATCH | Read and save delivery settings |
| `/api/workspace/profiles` | GET, POST | List or create profiles |
| `/api/workspace/profiles/:id` | PATCH, DELETE | Edit or remove a custom profile |
| `/api/workspace/profiles/:id/activate`, `/default`, `/duplicate` | POST | Activate, set default, or duplicate |
| `/api/workspace/onboarding` | GET, PATCH | Read setup status and advance or reset the wizard |

New notifications use the version-1 schema in `notifications.sqlite`. Profiles, onboarding, and delivery preferences use the existing settings configuration table without a schema change. There are no new environment variables. APIs use the existing loopback session and mutation origin checks. Studio remains a single-user workspace and its profile ownership follows that local session.

## Implementation and verification

The frontend components are in `src/components/navigation` and `src/features/{notifications,onboarding,workspace}`. The server-side routes, settings services and event store are in `src/services/workspace`. Lifecycle hooks in `server.mjs`, the existing stores, and GitHub source control publish notifications after actual state changes. Settings, the workspace manager and the Application Editor connect the new controls to existing behavior.

The automated suite covers command ranking and permission filtering, event deduplication and read states, layout bounds, and profile and setup restart persistence. The foundation HTTP check covers authenticated search, model connection through a local Ollama-compatible fixture, build event delivery with a real SSE connection, project import, and restart. Browser checks cover setup and resume, keyboard shortcuts, file search, notification actions, and profile switching with unsaved code. A disposable public GitHub clone verified the linked notification, repository search, and imported project in onboarding.

Live private GitHub authentication, external model providers, OS notification delivery, and third-party deployments require credentials or permission in the target environment.
