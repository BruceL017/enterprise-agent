# CLI Smoke Commands

These commands intentionally call the API Server instead of using direct database or runtime access.

```bash
npm run cli -- health
npm run cli -- session create "CLI smoke session"
npm run cli -- task create "CLI smoke task" --description "exercise task API"
npm run cli -- memory list
npm run cli -- skill list
npm run cli -- approvals list
npm run cli -- rollback list
npm run cli -- providers
npm run cli -- tools
npm run cli -- mcp
npm run cli -- audit
```
