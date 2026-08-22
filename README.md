# Ledgerly

## Run locally

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
$env:LEDGERLY_SECRET_KEY = "use-a-long-random-secret"
uvicorn main:app --reload
```

Open http://127.0.0.1:8000. Without `DATABASE_URL`, the API stores accounts, hashed passwords, revoked JWT IDs, and user-scoped transactions in local `ledgerly.db`.

For Render, set `DATABASE_URL` to a persistent PostgreSQL/Supabase connection string. The application will use that database instead of local SQLite; schema initialization only creates missing tables.
