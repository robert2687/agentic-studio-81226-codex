# Agentic Studio

A local engineering console for generating and reviewing static web prototypes. The built-in generator supports a task tracker, a calculator, a length converter, and a landing page. It uses the brief and attached text to shape the title, theme, labels, and example content.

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

## Runtime and release scope

The local JavaScript state machine performs planning, rendering, syntax checks, structure and security checks, asset measurement, and packaging. Failed validation re-enters the build and QA stages with a bounded repair attempt. Planning Only mode stops with the application spec. The role library includes the master brief and all 15 agent roles. The model uses the planning and design prompts to generate a structured plan. Implementation uses a static renderer, with no arbitrary code execution, separate agent workers, LangGraph, Docker, WebContainer, generated backends, or database provisioning.

Release previews run in an isolated browser frame. Visual inspection is manual, and tracker persistence is available in the exported app. The release screen provides source inspection, ZIP export, and GitHub Pages instructions. It leaves repository creation and deployment to the user.

```sh
npm test
```
