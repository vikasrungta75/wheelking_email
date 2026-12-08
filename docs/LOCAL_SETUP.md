# Running it on your own computer

Needs Node.js 22+ and PostgreSQL 15+ (or Docker for the database).

```bash
docker compose up -d          # local PostgreSQL (or use your own and change DATABASE_URL)
npm install
npm run setup-local           # writes .env (synthetic mail + offline rules), creates the tables, builds the app
npm run seed-demo             # optional: 12 months of synthetic history and a demo analysis run
npm start                     # http://localhost:8888
```

Sign in with the email and password you gave `setup-local`. With demo data you can also sign in as
`ops.head@wheelking-ops.example` (Operations department head) or `finance.viewer@wheelking-ops.example` (viewer),
password `DemoPassword1234`, to see department-level access.

## Switching to real mail and a real model

In `.env` (or Admin → Settings, which wins):

- `MAIL_SOURCE=graph` plus the Microsoft 365 values from [m365-setup.md](m365-setup.md), and the mailboxes under Admin → Settings → Mailboxes
- `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` (or `gemini` and `GEMINI_API_KEY`)

Restart. The analysis runs every 15 minutes (Admin → Settings → Analysis) and on **Run now**.

## Development

```bash
npm run dev:api               # API with reload, port 8888
npm run dev                   # web app with reload, port 5173 (proxies /api)
npm run typecheck
npm test                      # needs a throw-away database: TEST_DATABASE_URL (default postgres://wk:wk@localhost:5432/wk_test)
npm run eval                  # golden set against the configured AI provider
npm run make-golden           # regenerate seed/golden/golden-cases.json from server/synthetic.ts
```

`npm test` drops and recreates the schema in the test database, so never point `TEST_DATABASE_URL` at real data.
