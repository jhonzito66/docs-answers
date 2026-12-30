# Docs Answers

Ask a question about your documents and see the exact passage behind each answer.

**Status: in progress.** The application does not exist yet. The design is in [specs/01-mvp](specs/01-mvp/spec.md).

Development needs Node.js 26: `npm ci`, then `npm run typecheck`, `npm run lint` and `npm test`. The tests of the search model
are separate, because the first run downloads 133 MB from Hugging Face: `npm run test:model`.

How this project is built with AI agents: [docs/ai-workflow.md](docs/ai-workflow.md). License: [MIT](LICENSE).
