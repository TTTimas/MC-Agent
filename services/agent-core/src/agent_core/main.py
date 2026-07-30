"""Agent Core liveness and dependency readiness endpoints."""

import os
import socket
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen

from fastapi import FastAPI, Response, status
import psycopg

app = FastAPI(title="MC-Agent Core", version="0.0.0")
_MAX_SECRET_BYTES = 16 * 1024


def health() -> dict[str, str]:
    """Return process liveness without depending on other services."""
    return {"service": "agent-core", "status": "ok"}


def _read_secret_file(path: str) -> str:
    """Read a required UTF-8 runtime secret without exposing its contents."""
    try:
        material = Path(path).read_bytes()
    except OSError as error:
        raise RuntimeError(f"cannot read required secret file: {path}") from error
    if len(material) > _MAX_SECRET_BYTES:
        raise RuntimeError(f"required secret file is too large: {path}")
    try:
        value = material.decode("utf-8")
    except UnicodeDecodeError as error:
        raise RuntimeError(f"required secret file is not UTF-8: {path}") from error
    if value.endswith("\r\n"):
        value = value[:-2]
    elif value.endswith("\n"):
        value = value[:-1]
    if not value:
        raise RuntimeError(f"required secret is empty: {path}")
    if any(character in value for character in ("\x00", "\r", "\n")):
        raise RuntimeError(f"required secret contains invalid control characters: {path}")
    return value


def _gateway_ready(host: str, port: int) -> bool:
    try:
        with urlopen(f"http://{host}:{port}/readyz", timeout=1.0) as response:
            return response.status == 200
    except (OSError, URLError):
        return False


def _postgres_ready(
    *,
    host: str,
    port: int,
    database: str,
    user: str,
    password: str,
) -> bool:
    try:
        with psycopg.connect(
            host=host,
            port=port,
            dbname=database,
            user=user,
            password=password,
            connect_timeout=1,
        ) as connection:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
                return cursor.fetchone() == (1,)
    except (OSError, psycopg.Error):
        return False


def _redis_ready(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=1.0) as connection:
            connection.sendall(b"*1\r\n$4\r\nPING\r\n")
            return connection.recv(64) == b"+PONG\r\n"
    except OSError:
        return False


@app.get("/healthz")
def healthz() -> dict[str, str]:
    return health()


@app.get("/readyz")
def readyz(response: Response) -> dict[str, object]:
    try:
        postgres_password = _read_secret_file(
            os.getenv("POSTGRES_PASSWORD_FILE", "/run/secrets/postgres_password")
        )
    except RuntimeError:
        postgres_password = None
    dependencies = {
        "gateway": _gateway_ready(os.getenv("GATEWAY_HOST", "gateway"), 3000),
        "postgres": postgres_password is not None
        and _postgres_ready(
                host=os.getenv("POSTGRES_HOST", "postgres"),
                port=5432,
                database=os.getenv("POSTGRES_DB", "mc_agent"),
                user=os.getenv("POSTGRES_USER", "mc_agent"),
                password=postgres_password,
            ),
        "redis": _redis_ready(os.getenv("REDIS_HOST", "redis"), 6379),
    }
    ready = all(dependencies.values())
    if not ready:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return {
        "service": "agent-core",
        "status": "ready" if ready else "not-ready",
        "dependencies": dependencies,
    }
