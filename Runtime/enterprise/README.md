# Enterprise HTTP API

The enterprise API is a separate HTTP service. `Runtime/server.py` remains the
existing WebSocket JSON-RPC runtime and its wire protocol is unchanged.

For local development, start PostgreSQL and Azurite with `docker compose up -d`,
copy `.env.example` to `.env`, install the Python requirements, then apply the versioned schema and start the API:

```powershell
python -m pip install -r Runtime/requirements.txt
python -m Runtime.enterprise.migrations upgrade
python -m Runtime.enterprise.api.app
```

The HTTP API listens on port 8080 by default. Schema migrations are repeatable
and contain no seed data; `python -m Runtime.enterprise.migrations downgrade`
rolls back the most recently applied migration. OpenAPI JSON is available at
`/openapi.json`. Account creation at `POST /api/v1/auth/register`
creates the first tenant and grants the registering user its administrator role.
Authenticated tenant-scoped requests use a bearer access token; audit routes may
use `tenantId` to narrow the caller's visible tenant set.

For the static enterprise preview, run `npm run enterprise:dev` in another
terminal and open `http://127.0.0.1:8000`. Its development server serves the
existing files in `frontend/` and proxies `/api/*` to the local API at port 8080.
The existing `frontend/index.html` and `frontend/console.html` remain available.

The exact environment marker `SAREMBOK_ENV=development` selects Azure Blob
Storage's development connection string. Every other value uses
`STORAGE_ACCOUNT_URL` and `ManagedIdentityCredential`.
PostgreSQL is required in every environment; the enterprise API does not fall
back to the legacy SQLite runtime database.
