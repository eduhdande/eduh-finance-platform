import os
import secrets
import sqlite3
import time
import traceback
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated

import bcrypt
import jwt
from fastapi import Depends, FastAPI, Header, HTTPException, status
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from models import get_connection, init_db

SECRET_KEY = os.getenv("LEDGERLY_SECRET_KEY", "replace-this-secret-in-production")
ALGORITHM = "HS256"
TOKEN_TTL_HOURS = 24

app = FastAPI(title="Ledgerly API")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=True, allow_methods=["*"], allow_headers=["*"])


class Credentials(BaseModel):
    email: str
    password: str = Field(min_length=1)


class Registration(Credentials):
    full_name: str = Field(min_length=2, max_length=100)


class TransactionInput(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, min_length=1, max_length=160)
    category: str = Field(min_length=1, max_length=60)
    amount: float = Field(gt=0)
    type: str = Field(pattern="^(income|expense)$")
    date: date


def error(message: str, code: int = status.HTTP_400_BAD_REQUEST):
    raise HTTPException(status_code=code, detail=message)


def validate_email(email: str):
    return email.strip().lower()


def make_token(user_id: int) -> str:
    now = datetime.now(timezone.utc)
    payload = {"sub": str(user_id), "iat": int(now.timestamp()), "exp": int((now + timedelta(hours=TOKEN_TTL_HOURS)).timestamp()), "jti": secrets.token_urlsafe(16)}
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def current_token(authorization: Annotated[str | None, Header()] = None):
    if not authorization or not authorization.startswith("Bearer "):
        error("Authentication required.", status.HTTP_401_UNAUTHORIZED)
    token = authorization.removeprefix("Bearer ").strip()
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except jwt.ExpiredSignatureError:
        error("Session expired. Please log in again.", status.HTTP_401_UNAUTHORIZED)
    except jwt.InvalidTokenError:
        error("Invalid authentication token.", status.HTTP_401_UNAUTHORIZED)
    with get_connection() as connection:
        revoked = connection.execute("SELECT 1 FROM revoked_tokens WHERE jti = ?", (payload.get("jti"),)).fetchone()
    if revoked:
        error("Session has ended. Please log in again.", status.HTTP_401_UNAUTHORIZED)
    return token, payload


def user_from_token(auth=Depends(current_token)):
    _, payload = auth
    with get_connection() as connection:
        user = connection.execute("SELECT id, full_name, email, created_at FROM users WHERE id = ?", (int(payload["sub"]),)).fetchone()
    if not user:
        error("User account was not found.", status.HTTP_401_UNAUTHORIZED)
    return user, auth


def public_user(user):
    return {"id": user["id"], "full_name": user["full_name"], "email": user["email"], "created_at": user["created_at"]}


@app.on_event("startup")
def startup():
    init_db()


@app.get("/")
def root():
    return {"status": "online", "app": "Ledgerly API"}


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.post("/api/register")
def register(payload: Registration):
    email = validate_email(payload.email)
    full_name = payload.full_name.strip()
    if len(full_name) < 2:
        error("Enter your full name.")
    password_hash = bcrypt.hashpw(payload.password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
    try:
        with get_connection() as connection:
            cursor = connection.execute("INSERT INTO users (full_name, email, password_hash) VALUES (?, ?, ?) RETURNING id", (full_name, email, password_hash))
            user_id = cursor.fetchone()["id"]
            connection.commit()
            user = connection.execute("SELECT id, full_name, email, created_at FROM users WHERE id = ?", (user_id,)).fetchone()
    except sqlite3.IntegrityError:
        error("An account with that email already exists.")
    return {"access_token": make_token(user_id), "token_type": "bearer", "user": public_user(user)}


@app.post("/api/login")
def login(payload: Credentials):
    try:
        email = validate_email(payload.email)
        with get_connection() as connection:
            user = connection.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
        if not user:
            error("Account with this email does not exist.", status.HTTP_404_NOT_FOUND)
        if not bcrypt.checkpw(payload.password.encode("utf-8"), user["password_hash"].encode("utf-8")):
            error("Incorrect password.", status.HTTP_401_UNAUTHORIZED)
        return {"access_token": make_token(user["id"]), "token_type": "bearer", "user": public_user(user)}
    except HTTPException:
        raise
    except Exception as error:
        print("LOGIN_CRASH_REASON:", error)
        traceback.print_exc()
        return JSONResponse(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, content={"message": str(error)})


@app.post("/api/forgot-password")
def forgot_password(payload: dict[str, str]):
    email = validate_email(payload.get("email", ""))
    with get_connection() as connection:
        user = connection.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone()
    if not user:
        error("No account found with this email address.", status.HTTP_404_NOT_FOUND)
    return {"message": f"A password reset link has been sent to {email}."}


@app.get("/api/me")
def me(user_and_auth=Depends(user_from_token)):
    user, _ = user_and_auth
    return public_user(user)


@app.post("/api/logout")
def logout(user_and_auth=Depends(user_from_token)):
    _, (token, payload) = user_and_auth
    with get_connection() as connection:
        connection.execute("INSERT OR REPLACE INTO revoked_tokens (jti, expires_at) VALUES (?, ?)", (payload["jti"], payload["exp"]))
        connection.execute("DELETE FROM revoked_tokens WHERE expires_at < ?", (int(time.time()),))
        connection.commit()
    return {"message": "Logged out successfully."}


def transaction_response(row):
    return {"id": row["id"], "title": row["description"], "description": row["description"], "category": row["category"], "amount": row["amount"], "type": row["type"], "date": row["date"]}


@app.get("/api/transactions")
def list_transactions(user_and_auth=Depends(user_from_token)):
    user, _ = user_and_auth
    with get_connection() as connection:
        rows = connection.execute("SELECT id, description, category, amount, type, date FROM transactions WHERE user_id = ? ORDER BY date DESC, id DESC", (user["id"],)).fetchall()
    return [transaction_response(row) for row in rows]


@app.get("/api/summary")
def summary(user_and_auth=Depends(user_from_token)):
    user, _ = user_and_auth
    with get_connection() as connection:
        totals = connection.execute(
            "SELECT type, COALESCE(SUM(amount), 0) AS total FROM transactions WHERE user_id = ? GROUP BY type",
            (user["id"],),
        ).fetchall()
    values = {row["type"]: float(row["total"]) for row in totals}
    income = values.get("income", 0.0)
    expenses = values.get("expense", 0.0)
    return {"total_income": income, "total_expenses": expenses, "net_balance": income - expenses}


@app.post("/api/transactions", status_code=status.HTTP_201_CREATED)
def create_transaction(payload: TransactionInput, user_and_auth=Depends(user_from_token)):
    user, _ = user_and_auth
    title = (payload.title or payload.description or "").strip()
    if not title:
        error("A transaction title is required.")
    with get_connection() as connection:
        cursor = connection.execute("INSERT INTO transactions (user_id, description, category, amount, type, date) VALUES (?, ?, ?, ?, ?, ?)", (user["id"], title, payload.category.strip(), payload.amount, payload.type, payload.date.isoformat()))
        connection.commit()
        row = connection.execute("SELECT id, description, category, amount, type, date FROM transactions WHERE id = ? AND user_id = ?", (cursor.lastrowid, user["id"])).fetchone()
    return transaction_response(row)


@app.delete("/api/transactions/{transaction_id}")
def delete_transaction(transaction_id: int, user_and_auth=Depends(user_from_token)):
    user, _ = user_and_auth
    with get_connection() as connection:
        cursor = connection.execute("DELETE FROM transactions WHERE id = ? AND user_id = ?", (transaction_id, user["id"]))
        connection.commit()
    if cursor.rowcount == 0:
        error("Transaction not found.", status.HTTP_404_NOT_FOUND)
    return {"message": "Transaction deleted.", "id": transaction_id}


app.mount("/", StaticFiles(directory=Path(__file__).parent, html=True), name="frontend")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=int(os.getenv("PORT", "8000")))
