# AssignX Backend

NestJS backend foundation with PostgreSQL and Prisma ORM.

## Prerequisites

- **Node.js** >= 18.x (tested with v22.19.0)
- **npm** >= 9.x
- **PostgreSQL** 14+ (local install or Docker)
- **Docker** (optional, for local PostgreSQL via Docker Compose)

## Quick Start

### 1. Install Dependencies

```bash
npm install
```

### 2. Set Up Environment

Copy the example environment file and fill in your values:

```bash
cp .env.example .env
```

Edit `.env` with your local PostgreSQL credentials:

```env
NODE_ENV=development
PORT=3000
API_PREFIX=api/v1
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/assignx_dev?schema=public
LOG_LEVEL=debug
CORS_ORIGINS=http://localhost:3000,http://localhost:5173
SWAGGER_ENABLED=true
```

### 3. Start Local PostgreSQL

**Option A: Docker Compose** (recommended)

```bash
docker compose up -d
```

**Option B: Native PostgreSQL**

Create the database manually:

```sql
CREATE DATABASE assignx_dev;
```

### 4. Generate Prisma Client

```bash
npm run prisma:generate
```

### 5. Run Initial Database Migration

```bash
npm run prisma:migrate:dev
```

> **Note:** This requires an accessible PostgreSQL database configured in `.env`.

### 6. Start Development Server

```bash
npm run start:dev
```

The API will be available at `http://localhost:3000/api/v1`.

### 7. Access Swagger Documentation

When `SWAGGER_ENABLED=true`, Swagger UI is available at:

```
http://localhost:3000/api/v1/docs
```

## Available Scripts

| Script | Description |
|---|---|
| `npm run start` | Start the application |
| `npm run start:dev` | Start with file watching (development) |
| `npm run start:debug` | Start with debug mode and file watching |
| `npm run build` | Build the production bundle |
| `npm run start:prod` | Start the production build |
| `npm run lint` | Run ESLint |
| `npm run format` | Format code with Prettier |
| `npm test` | Run unit tests |
| `npm run test:e2e` | Run end-to-end tests |
| `npm run test:cov` | Run tests with coverage report |
| `npm run prisma:generate` | Generate Prisma Client |
| `npm run prisma:migrate:dev` | Create and apply a development migration |
| `npm run prisma:migrate:deploy` | Apply committed migrations (staging/production) |
| `npm run prisma:studio` | Open Prisma Studio database browser |

## Project Structure

```
src/
  main.ts                                    # Application entry point
  app.module.ts                              # Root module
  config/
    configuration.ts                         # Centralized configuration
    env.validation.ts                        # Environment variable validation
    env.validation.spec.ts                   # Env validation tests
  common/
    filters/
      global-exception.filter.ts             # Global exception handler
      global-exception.filter.spec.ts        # Exception filter tests
    interceptors/
      logging.interceptor.ts                 # Request logging with correlation ID
  database/
    prisma/
      prisma.module.ts                       # Prisma DI module (global)
      prisma.service.ts                      # Prisma Client wrapper
      prisma.service.spec.ts                 # Prisma service tests
  modules/
    health/
      health.module.ts                       # Health check module
      health.controller.ts                   # Health endpoints
      health.controller.spec.ts              # Health controller tests
      health.service.ts                      # Health check logic
      health.service.spec.ts                 # Health service tests
prisma/
  schema.prisma                              # Database schema
test/
  app.e2e-spec.ts                            # End-to-end tests
  jest-e2e.json                              # E2E Jest configuration
```

## Environment Configuration

### Local Development
- Uses `.env` file (gitignored)
- Verbose logging, Swagger enabled
- Developer-owned local PostgreSQL

### Staging
- Secrets injected via deployment environment variables
- Production-like logging and configuration
- Migrations applied explicitly with `prisma migrate deploy`
- Swagger can be enabled if secured

### Production
- Secrets injected securely (never committed)
- Safe error responses (no stack traces or internal details)
- Appropriate log level (info or warn)
- Swagger disabled by default
- Migrations applied explicitly with `prisma migrate deploy`

> **Never** use `prisma migrate dev` or `prisma db push` in staging or production.

## Database Migrations

### Creating a New Migration (Development)

1. Modify `prisma/schema.prisma`
2. Run: `npm run prisma:migrate:dev`
3. Enter a descriptive migration name when prompted
4. Commit the generated migration files

### Deploying Migrations (Staging/Production)

```bash
npx prisma migrate deploy
```

This applies all pending committed migrations without creating new ones.

## Running Tests

```bash
# Unit tests
npm test

# Unit tests with coverage
npm run test:cov

# End-to-end tests (requires database)
npm run test:e2e
```

## Troubleshooting

### "Environment validation failed"
Ensure all required variables are set in your `.env` file. Compare with `.env.example`.

### Database connection errors
1. Verify PostgreSQL is running: `docker compose ps` or check your local install
2. Verify `DATABASE_URL` in `.env` matches your PostgreSQL credentials
3. Ensure the database exists: `CREATE DATABASE assignx_dev;`

### Prisma Client errors
Run `npm run prisma:generate` after any `schema.prisma` changes.

### Port already in use
Change the `PORT` value in `.env` or stop the conflicting process.

## Adding New Features

1. Create a new module under `src/modules/<feature>/`
2. Add models to `prisma/schema.prisma` if needed
3. Create a migration: `npm run prisma:migrate:dev`
4. Register the module in `src/app.module.ts`
5. Add appropriate tests
