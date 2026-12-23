# Verification report

Baseline on main at 58de2ec passed 89 tests in 13.35 seconds. The updated npm run check passed 91 tests in 9.02 seconds for the unit suite, plus foundation and command HTTP checks. After adding undo and redo assertions to the AI proposal test, the editor suite passed 4 of 4 again. SQLite printed its experimental warning and the foundation fixture intentionally exercised an invalid release. The restart report found zero pre-existing user releases and editable projects in the disposable data directory.

| Scenario | Evidence |
|---|---|
| 1 Create | Playwright submitted a garden task tracker brief using the built-in generator and opened the result |
| 2 Open | Reopened the working copy from Projects and opened app.js directly from the generated source |
| 3 Import | GitHub import route opened. Live remote import was not completed |
| 4 Clone | Browser opened the clone dialog. Automated fixture used real Git against a local origin |
| 5 Edit | Edited index.html, saved, reloaded, verified contents, undid the edit and downloaded app.js |
| 6 Views | Switched Code, Visual and Preview with an unsaved change retained |
| 7–8 AI changes | Fixture checked file scope, validation, approval, undo and redo. No live paid provider |
| 9–11 Run, stop, preview | Rendered the saved app in an isolated frame, stopped and reopened preview. No Docker or external server lifecycle test |
| 12 Mode | Preserved the prompt through mode changes and reloaded Advanced successfully |
| 13 Provider | Added a credential-free Ollama profile to the disposable instance and verified it after reload. No external inference |
| 14 Tests | Local release QA, test discovery and runner tests, HTTP checks and command checks passed |
| 15–16 Lifecycle | Favorited, archived, restored and reopened the disposable project. Saved source and mode persisted |
| 17 Git | Local fixture tested working tree operations, commits and merge protections. Browser opened Source Control for the selected project |
| 18 Layout | Chromium checked editor, Projects, Settings, Automation and Studio at 1280×800, 1366×768, 1440×900, 1920×1080 and 1024×720. No document overflow observed. Side preview present at all four wide sizes and absent at 1024 |

Additional routes covered providers, GitHub import, runtime, library, knowledge, orchestration, quality, technical tools, command center, templates, deployment, extensions, session and Home. Control-K opened the palette. No page exceptions or console errors were captured on the final responsive run. This does not certify every interaction or browser.

## Performance

At 1366×768 on the initial Studio route, the same count of rendered buttons, inputs, selects, textareas, summaries and links with a bounding box starting above the viewport bottom went from 68 to 39 in Simple mode, down 42.6%. This is a layout proxy, including horizontally clipped elements. Total DOM controls increased from 141 to 147. Navigation load event time was 267 ms before and 215, 234 and 312 ms on updated spot checks. The variation does not establish a speedup. Memory, sustained CPU, screen reader behavior, physical device performance, live OAuth, real deployment and production data were not measured.
