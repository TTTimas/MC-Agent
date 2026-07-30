import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).parents[1] / "src"))

from fastapi import Response

from agent_core.main import (
    _gateway_ready,
    _postgres_ready,
    _read_secret_file,
    _redis_ready,
    health,
    readyz,
)


class HealthTest(unittest.TestCase):
    def test_health_returns_ok_status(self) -> None:
        self.assertEqual(health(), {"service": "agent-core", "status": "ok"})

    @patch("agent_core.main.urlopen")
    def test_gateway_readiness_requires_http_200(self, urlopen: MagicMock) -> None:
        urlopen.return_value.__enter__.return_value.status = 200

        self.assertTrue(_gateway_ready("gateway", 3000))
        urlopen.assert_called_once_with("http://gateway:3000/readyz", timeout=1.0)

    @patch("agent_core.main.urlopen")
    def test_gateway_readiness_rejects_non_200(self, urlopen: MagicMock) -> None:
        urlopen.return_value.__enter__.return_value.status = 503

        self.assertFalse(_gateway_ready("gateway", 3000))

    @patch("agent_core.main.psycopg.connect")
    def test_postgres_readiness_executes_query(self, connect: MagicMock) -> None:
        cursor = connect.return_value.__enter__.return_value.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = (1,)
        credential = "unit-" + "credential"

        self.assertTrue(
            _postgres_ready(
                host="postgres",
                port=5432,
                database="mc_agent",
                user="mc_agent",
                password=credential,
            )
        )
        connect.assert_called_once_with(
            host="postgres",
            port=5432,
            dbname="mc_agent",
            user="mc_agent",
            password=credential,
            connect_timeout=1,
        )
        cursor.execute.assert_called_once_with("SELECT 1")

    def test_secret_file_strips_one_trailing_line_ending(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            secret_path = Path(directory) / "postgres_password"
            secret_path.write_bytes(b"unit-credential\r\n")

            self.assertEqual(_read_secret_file(str(secret_path)), "unit-credential")

    def test_secret_file_rejects_missing_or_empty_material(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            missing_path = Path(directory) / "missing"
            empty_path = Path(directory) / "empty"
            empty_path.write_bytes(b"")

            with self.assertRaisesRegex(RuntimeError, "cannot read required secret"):
                _read_secret_file(str(missing_path))
            with self.assertRaisesRegex(RuntimeError, "required secret is empty"):
                _read_secret_file(str(empty_path))

    @patch("agent_core.main.socket.create_connection")
    def test_redis_readiness_requires_pong(self, create_connection: MagicMock) -> None:
        connection = create_connection.return_value.__enter__.return_value
        connection.recv.return_value = b"+PONG\r\n"

        self.assertTrue(_redis_ready("redis", 6379))
        connection.sendall.assert_called_once_with(b"*1\r\n$4\r\nPING\r\n")

        connection.recv.return_value = b"-LOADING still loading\r\n"
        self.assertFalse(_redis_ready("redis", 6379))

    @patch("agent_core.main._redis_ready", return_value=True)
    @patch("agent_core.main._postgres_ready", return_value=True)
    @patch("agent_core.main._gateway_ready", return_value=False)
    @patch("agent_core.main._read_secret_file", return_value="runtime-credential")
    def test_core_is_not_ready_when_gateway_reports_not_ready(
        self,
        _secret_file: MagicMock,
        _gateway: MagicMock,
        _postgres: MagicMock,
        _redis: MagicMock,
    ) -> None:
        response = Response()

        result = readyz(response)

        self.assertEqual(response.status_code, 503)
        self.assertEqual(result["status"], "not-ready")
        self.assertEqual(
            result["dependencies"],
            {"gateway": False, "postgres": True, "redis": True},
        )
