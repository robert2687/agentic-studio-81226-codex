# Agentic Studio

Agentic Studio generates runnable web projects from a brief. Select **Full-stack app** for a single-user workspace with a responsive frontend, a JSON records API, and SQLite storage. Select **Static prototype** for a tracker, calculator, length converter, or landing page.

## Run locally

Requires Node.js 22.15 or later. No package installation is needed.

```sh
npm start
```

Open http://127.0.0.1:4173. Use **Use example** to start with a tracker brief. Run logs and releases are saved in `.studio-data/`.

## Inputs and optional models

Upload supported text and source files or provide a public GitHub repository URL to use its README as context. Repository contents are read-only and the repository is never cloned or executed.

| Route | Server environment |
| --- | --- |
| Built-in | No configuration |
| OpenAI | `OPENAI_API_KEY` and `OPENAI_MODEL`. Choose a model that supports Chat Completions JSON mode. |
| Ollama | `OLLAMA_MODEL`. Start Ollama on port 11434 and install that model first. |

Select the configured route in **Settings**. Set `OPENAI_VISION=1` or `OLLAMA_VISION=1` when the selected model accepts images. When using a model route, the brief and relevant context are sent to that provider. OpenAI usage can incur charges. The console logs reported model tokens and caps requested output per attempt. It does not impose a dollar cap.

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
