import os
import importlib
import sqlite3
from pathlib import Path

DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
DATABASE_PATH = Path(__file__).with_name("ledgerly.db")


class DatabaseConnection:
    def __init__(self, connection, postgres=False):
        self.connection = connection
        self.postgres = postgres

    def __enter__(self):
        return self

    def __exit__(self, exception_type, exception_value, traceback):
        if exception_type:
            self.connection.rollback()
        self.connection.close()

    def execute(self, query, parameters=()):
        if self.postgres:
            query = query.replace("?", "%s")
            cursor = self.connection.cursor()
            cursor.execute(query, parameters)
            return cursor
        return self.connection.execute(query, parameters)

    def executescript(self, script):
        if self.postgres:
            script = script.replace("INTEGER PRIMARY KEY AUTOINCREMENT", "SERIAL PRIMARY KEY")
            for statement in script.split(";"):
                statement = statement.strip()
                if statement:
                    self.execute(statement)
            return
        self.connection.executescript(script)

    def commit(self):
        self.connection.commit()


def get_connection():
    if DATABASE_URL:
        try:
            psycopg2 = importlib.import_module("psycopg2")
            RealDictCursor = importlib.import_module("psycopg2.extras").RealDictCursor
        except ImportError as error:
            raise RuntimeError("DATABASE_URL is set, but psycopg2-binary is not installed.") from error

        postgres_url = DATABASE_URL.replace("postgres://", "postgresql://", 1)
        connection = psycopg2.connect(postgres_url, cursor_factory=RealDictCursor)
        return DatabaseConnection(connection, postgres=True)

    connection = sqlite3.connect(DATABASE_PATH)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return DatabaseConnection(connection)


def init_db():
    with get_connection() as connection:
        connection.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                full_name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE COLLATE NOCASE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                description TEXT NOT NULL,
                category TEXT NOT NULL,
                amount REAL NOT NULL CHECK(amount > 0),
                type TEXT NOT NULL CHECK(type IN ('income', 'expense')),
                date TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS revoked_tokens (
                jti TEXT PRIMARY KEY,
                expires_at INTEGER NOT NULL
            );
            """
        )
