# Enterprise Agent 项目交接说明

你正在接手一个企业级中控 Agent 项目。目标是基于当前工程继续推进，不要重开炉灶，不要偏离原始 `enterprise-agent-spec.md`。

## 1. 项目路径

```bash
cd enterprise-agent
```

开始前必须先阅读：

- `enterprise-agent-spec.md`
- `README.md`
- `enterprise-agent-v0.1-implementation-report.md`

## 2. 当前目标

当前项目约 **98/100**，版本为 `v0.1.0-rc.1`。当前阶段目标是保持范围冻结，完成企业单租户试运行前的交付可信度验证。

核心方向不是继续堆功能，而是保证另一个工程师可以部署、验证、审计、排障、备份、恢复和回滚：

- 运行 `npm run test`、`npm run smoke`、`npm run acceptance:workflows`、`npm run release:check`
- 使用 `RUNBOOK.md`、`DEPLOYMENT.md`、`BACKUP_RESTORE.md`、`SECURITY_REVIEW.md`、`UAT_REPORT.md` 完成交接
- 真实外部写操作继续保持 mock/safe boundary；真实 Provider 和 GitHub read-only 只在测试/只读边界启用

## 3. 绝对约束

不要违反以下规则：

1. 不接真实 Lark / Telegram / GitLab / Supabase / MCP 生产写能力。
2. 外部系统默认使用 mock/safe adapter；GitHub read-only 和 OpenAI-compatible provider 可以在测试/只读边界验证。
3. CLI 不允许直连数据库或 Agent Runtime，只能通过 API Server。
4. Agent 不允许修改平台源码、后端逻辑、数据库 schema、前端代码。
5. Agent 自我进化只允许更新 Skill / SOP / Workflow Template / Prompt Guidance / 工具经验 / 避坑库 / 任务产物。
6. 生产环境和高风险操作必须进入审批。
7. 测试环境和低风险操作可以自动执行。
8. 所有工具调用必须写入 `task_events`、`tool_calls`，有副作用的工具必须有 `rollback_plans`。
9. 不要做 landing page，不要做无关 UI 装饰，不要引入重型 agent framework。
10. 不要删除 Docker volume 或重置数据库，除非用户明确要求。

## 4. 当前已实现

已完成：

- Docker Compose 栈：
  - Postgres + pgvector
  - API Server
  - Agent Runtime
  - Web Console
- API Server：
  - tasks
  - sessions
  - memories
  - skills
  - approvals
  - rollback plans
  - replay
  - audit
  - providers
  - tools
  - mcp mock
- Agent Runtime：
  - 状态机
  - task executor
  - provider router
  - memory service
  - skill service
  - tool executor
  - subagent manager
  - replay service
  - rollback service
  - mcp gateway mock
- CLI：
  - `agent chat`
  - `agent session`
  - `agent task`
  - `agent memory`
  - `agent skill`
  - `agent approvals`
  - `agent rollback`
  - `agent providers/tools/mcp/audit`
- Web Console：
  - dashboard
  - task list/detail
  - execution trace
  - tool calls
  - memory
  - skill
  - approval
  - rollback
  - provider/tool/MCP panels
  - sessions overview
- Smoke test 已覆盖：
  - task create
  - task execute
  - events
  - tool calls
  - memories
  - skill versions
  - rollback plans
  - artifacts
  - session message -> linked task -> execution

## 5. 当前验证命令

继续开发前先跑：

```bash
docker compose ps
docker compose config
npm run typecheck
npm run test:agent
npm run smoke
```

当前已知可通过：

```bash
docker compose up -d --build
npm run smoke
npm run typecheck
npm run build --workspace @enterprise-agent/api
npm run build --workspace @enterprise-agent/web
npm run build --workspace @enterprise-agent/cli
npm run test:agent
```

服务地址：

```text
Web Console: http://localhost:5173
API Server: http://localhost:3001
Agent Runtime: http://localhost:8000
PostgreSQL: localhost:55432
```

## 6. 重要经验，不能再犯

1. 无 body 的 POST 不要带 `content-type: application/json`，否则 Fastify 会报 `FST_ERR_CTP_EMPTY_JSON_BODY`。
2. Postgres 不要映射宿主机 `5432`，当前使用 `55432:5432`。
3. `asyncpg` 读 `jsonb` 可能是字符串，使用前要解析。`task_store.py` 已处理 `result` 和 `plan_state`。
4. Agent plan 必须默认包含 `file.write`，否则 smoke 会因为没有 artifact 失败。
5. Approval resume 不能重新规划任务，必须基于 `tasks.plan_state` 和 `pending_tool_index` 继续执行。
6. 多个高风险工具可能导致多次 `waiting_approval`，这是正确行为，不要当成失败。
7. 搜索文件不要扫爆 `node_modules`：

```bash
rg --files -g '!node_modules/**' -g '!dist/**' -g '!__pycache__/**'
```

## 7. 下一阶段优先任务

请按顺序推进，不要乱跳：

### A. Release Candidate 验证

- 每次改动后跑 `npm run release:check`
- 保持 `RELEASE_NOTES.md`、`CHANGELOG.md`、`RUNBOOK.md`、`DEPLOYMENT.md`、`BACKUP_RESTORE.md`、`SECURITY_REVIEW.md`、`UAT_REPORT.md` 同步

### B. GA 前剩余生产化

- OIDC/SSO、session expiry、per-user audit identity
- managed migration runner/schema migration table
- OpenTelemetry traces、log shipping、alert rules、dashboards
- 真实 embedding provider 与 retrieval benchmark
- 测试环境 Lark/Supabase/GitLab/MCP 只读或可回滚 adapter

## 8. 推荐下一步执行

建议新会话第一步：

```bash
docker compose ps
npm run smoke
npm run typecheck
npm run test:agent
```

然后优先实现：

1. Web Session detail + Replay/Audit 视图
2. API/Runtime approval resume 自动测试
3. CLI command smoke test
4. Rollback dry-run/execute 测试
5. 更新 README 和 implementation report

## 9. 完成 60/100 的验收标准

当前 RC 验收标准：

- `docker compose up -d --build` 通过
- `npm run test`、`npm run smoke`、`npm run acceptance:workflows`、`npm run release:check` 通过
- `npm run ops:backup` 和 `npm run ops:restore -- --check <backup.sql>` 通过
- 独立数据库 restore drill 已验证或在目标环境复验
- 无 P0/P1 安全、数据、部署阻塞项

## 10. 不要做的事

- 不要接真实外部服务。
- 不要重构掉当前 API/Runtime/Web/CLI 主结构。
- 不要把 mock adapter 改成真实 SDK。
- 不要引入 LangChain/AutoGen/CrewAI 等重框架。
- 不要删除现有 migration。
- 不要为了测试随意 `docker compose down -v`。
- 不要绕过 API Server 操作任务。

这份文档的核心原则是：新会话必须在现有 `v0.1.0-rc.1` / 98/100 的工程上做交付可信度加固，而不是重新设计、重写、绕过控制面或贸然接生产外部系统。
