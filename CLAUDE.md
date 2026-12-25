# CLAUDE.md

## Team workflow

Used by the team skills (/write-spec, /document-feature, /create-tickets, /change-request, /start-ticket, /finish-ticket, /review-pr). Keep it up to date.

### Jira
- Site: assignx.atlassian.net
- Project key: AD
- Issue types: new work = Story, change = Story, bug = Bug
- Epics: one Epic per feature
- Statuses: To Do = To Do, In Progress = In Progress, In Review = Under Review, Done = Done
- PM: jaspreet (Jira account: to confirm)
- GitHub for Jira installed: no

### GitHub
- Repository: nitin612/assignX-backend (https://github.com/nitin612/assignX-backend)
- Default branch: main
- When the default branch changes: nothing (no CI, no deploy)
- Pushing and pull requests: Claude commits on a local branch only. The developer pushes the branch and opens the pull request themselves. Claude does not run `git push` or `gh pr create`.

### Commands
- Install: `npm ci && npx prisma generate`
- Run locally: `docker compose up -d postgres && npm run start:dev` (http://localhost:3000/api/v1, Swagger at /api/v1/docs)
- Tests: `npm test` (e2e: `npm run test:e2e`, needs a database)
- Lint: `npx eslint "{src,apps,libs,test}/**/*.ts"` (do not use `npm run lint` for checks: it runs --fix)
- Type check: `npx tsc --noEmit`
- Format check: `npx prettier --check "src/**/*.ts" "test/**/*.ts"`
- Migrations: run `npm run prisma:migrate:dev`, roll back: none (Prisma has no down migrations; write a new reversing migration), create `npx prisma migrate dev --name <name>`
- Seed data: `npm run seed:demo` (local demo accounts, projects and chats; `-- --dry-run` previews and rolls back, `-- --reset` clears the demo projects' chats first). `npm run seed:chat` sets random test passwords in prisma/seed-chat.out.json

### Project
- Stack: TypeScript, NestJS 11, Prisma 6, PostgreSQL 16, Socket.IO, Razorpay, Anthropic SDK (chat screening)
- Folder structure: src/modules/<feature> (controller, service, dto, specs), src/common (filters, interceptors, adapters, utils), src/config, src/database/prisma, prisma/ (schema, migrations, seed), test/ (e2e), docs/ and documentation/ (plans, audit)
- User roles: CLIENT, DOER, SUPERVISOR, QQD, SUPPORT, ADMIN, FOUNDER
- Environments: local, staging (none), production. Claude never deploys or touches production.

### Features
| Feature | Spec | Main folders |
|---|---|---|
| auth | none yet | src/modules/auth, src/common/utils |
| users | none yet | src/modules/users |
| notifications | none yet | src/modules/notifications |
| support-tickets | none yet | src/modules/tickets |
| work | docs/specs/work.md | src/modules/projects |
| chat | docs/chat-api-contract.md (plan in docs/superpowers/plans/2026-12-18-chat-module.md) | src/modules/chat, src/common/adapters |
| payments | none yet (flow spec in docs/payments/PAYMENT_FLOW_SPEC.md) | src/modules/payments, src/config |
| doer | docs/specs/doer-work.md | src/modules/doer |
| task-drafts | docs/specs/task-drafts.md | none yet |
| platform | none yet | src/main.ts, src/common, src/config, src/modules/health, prisma |
