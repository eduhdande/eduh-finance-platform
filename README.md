# Ledgerly

## Run locally

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
$env:LEDGERLY_SECRET_KEY = "use-a-long-random-secret"
uvicorn main:app --reload
```

Open http://127.0.0.1:8000. The API stores accounts, hashed passwords, revoked JWT IDs, and user-scoped transactions in `ledgerly.db`.
