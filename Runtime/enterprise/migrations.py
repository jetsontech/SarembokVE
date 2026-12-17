"""Repeatable PostgreSQL schema migrations for the enterprise API."""

import argparse
import os
from pathlib import Path
from typing import Any


MIGRATION_DIR = Path(__file__).with_name("migrations")


def _migration_files() -> list[tuple[str, Path, Path]]:
    files = []
    for up_path in sorted(MIGRATION_DIR.glob("*.up.sql")):
        version = up_path.name.removesuffix(".up.sql")
        down_path = MIGRATION_DIR / f"{version}.down.sql"
        if not down_path.is_file():
            raise RuntimeError(f"Missing rollback for migration {version}")
        files.append((version, up_path, down_path))
    return files


def _execute_script(connection: Any, path: Path) -> None:
    # Migration scripts contain plain SQL statements; splitting avoids relying
    # on driver-specific multi-statement execution behavior.
    for statement in path.read_text(encoding="utf-8").split(";"):
        if statement.strip():
            connection.execute(statement)


def migrate(database_url: str, action: str = "upgrade") -> list[str]:
    import psycopg

    completed: list[str] = []
    with psycopg.connect(database_url) as connection:
        connection.execute(
            """CREATE TABLE IF NOT EXISTS enterprise_schema_migrations (
                version TEXT PRIMARY KEY,
                applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            )"""
        )
        connection.execute("SELECT pg_advisory_xact_lock(794625431)")
        applied = {
            row[0]
            for row in connection.execute(
                "SELECT version FROM enterprise_schema_migrations"
            ).fetchall()
        }
        migrations = _migration_files()

        if action == "upgrade":
            for version, up_path, _ in migrations:
                if version in applied:
                    continue
                _execute_script(connection, up_path)
                connection.execute(
                    "INSERT INTO enterprise_schema_migrations(version) VALUES (%s)",
                    (version,),
                )
                completed.append(version)
        elif action == "downgrade":
            latest = next(
                (item for item in reversed(migrations) if item[0] in applied), None
            )
            if latest:
                version, _, down_path = latest
                _execute_script(connection, down_path)
                connection.execute(
                    "DELETE FROM enterprise_schema_migrations WHERE version=%s",
                    (version,),
                )
                completed.append(version)
        else:
            raise ValueError(f"Unsupported migration action: {action}")
    return completed


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("upgrade", "downgrade"))
    args = parser.parse_args()
    from dotenv import load_dotenv

    load_dotenv(override=False)
    database_url = os.getenv(
        "DATABASE_URL", "postgresql://sarembok:sarembok@localhost:5432/sarembok"
    )
    completed = migrate(database_url, args.action)
    print(f"{args.action}: {', '.join(completed) if completed else 'no changes'}")


if __name__ == "__main__":
    main()
