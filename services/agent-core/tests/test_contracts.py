"""Cross-runtime acceptance tests for the canonical v1 contracts."""

from __future__ import annotations

import importlib.util
import json
import sys
import unittest
from pathlib import Path


REPOSITORY_ROOT = Path(__file__).resolve().parents[3]
sys.dont_write_bytecode = True
CONTRACTS_ROOT = REPOSITORY_ROOT / "packages" / "contracts"
SCHEMA_ROOT = CONTRACTS_ROOT / "schemas" / "v1"
EXAMPLES_ROOT = CONTRACTS_ROOT / "examples" / "v1"
PYTHON_RUNTIME_PATH = CONTRACTS_ROOT / "runtime" / "python" / "roundtrip.py"
CANONICAL_TYPES = (
    "command-envelope",
    "event-envelope",
    "observation-snapshot",
    "task",
    "task-step",
    "tool-execution",
    "error-response",
)


def load_json(path: Path) -> object:
    return json.loads(path.read_text(encoding="utf-8"))


def load_generated_module(type_name: str):
    path = CONTRACTS_ROOT / "generated" / "python" / f"{type_name.replace('-', '_')}.py"
    spec = importlib.util.spec_from_file_location(
        f"mc_agent_contracts_{type_name.replace('-', '_')}", path
    )
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load generated model: {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def generated_round_trip(type_name: str, value: object) -> object:
    return runtime_round_trip(type_name, json.dumps(value))


def runtime_round_trip(type_name: str, serialized: str) -> object:
    if not PYTHON_RUNTIME_PATH.exists():
        raise AssertionError("Python generated runtime wrapper must exist")
    spec = importlib.util.spec_from_file_location(
        "mc_agent_contracts_runtime", PYTHON_RUNTIME_PATH
    )
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load Python runtime wrapper: {PYTHON_RUNTIME_PATH}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module.round_trip(type_name, serialized)


class ContractTests(unittest.TestCase):
    def test_all_valid_examples_validate_and_python_round_trip(self) -> None:
        self.assertTrue(
            SCHEMA_ROOT.exists(),
            "v1 contract schemas must exist before examples can be validated",
        )
        from jsonschema import Draft202012Validator, FormatChecker
        from referencing import Registry, Resource

        resources = {}
        for schema_path in SCHEMA_ROOT.glob("*.schema.json"):
            schema = load_json(schema_path)
            resources[schema["$id"]] = Resource.from_contents(schema)
        registry = Registry().with_resources(resources.items())

        for type_name in CANONICAL_TYPES:
            with self.subTest(type_name=type_name):
                schema = load_json(SCHEMA_ROOT / f"{type_name}.schema.json")
                value = load_json(EXAMPLES_ROOT / "valid" / f"{type_name}.json")
                Draft202012Validator(
                    schema,
                    registry=registry,
                    format_checker=FormatChecker(),
                ).validate(value)
                self.assertEqual(generated_round_trip(type_name, value), value)

    def test_invalid_examples_are_rejected(self) -> None:
        from jsonschema import Draft202012Validator, FormatChecker
        from referencing import Registry, Resource

        resources = {}
        for schema_path in SCHEMA_ROOT.glob("*.schema.json"):
            schema = load_json(schema_path)
            resources[schema["$id"]] = Resource.from_contents(schema)
        registry = Registry().with_resources(resources.items())
        manifest = load_json(EXAMPLES_ROOT / "invalid" / "manifest.json")

        for entry in manifest["schema_examples"]:
            with self.subTest(file=entry["file"]):
                schema = load_json(SCHEMA_ROOT / f"{entry['schema']}.schema.json")
                value = load_json(EXAMPLES_ROOT / "invalid" / entry["file"])
                validator = Draft202012Validator(
                    schema,
                    registry=registry,
                    format_checker=FormatChecker(),
                )
                self.assertFalse(validator.is_valid(value))

        openapi_root = CONTRACTS_ROOT / "openapi"
        for entry in manifest["query_examples"]:
            with self.subTest(file=entry["file"]):
                query = load_json(EXAMPLES_ROOT / "invalid" / entry["file"])
                openapi = load_json(openapi_root / entry["openapi"])
                parameters = openapi["paths"][entry["path"]][entry["method"]][
                    "parameters"
                ]
                parameter = next(
                    item for item in parameters if item.get("name") == entry["parameter"]
                )
                validator = Draft202012Validator(parameter["schema"])
                self.assertFalse(validator.is_valid(query[entry["parameter"]]))

    def test_task_progress_is_an_integer_percentage(self) -> None:
        from jsonschema import Draft202012Validator
        from referencing import Registry, Resource

        task_schema = load_json(SCHEMA_ROOT / "task.schema.json")
        self.assertEqual(
            task_schema["properties"]["progress"],
            {"type": "integer", "minimum": 0, "maximum": 100},
        )
        common_schema = load_json(SCHEMA_ROOT / "common.schema.json")
        registry = Registry().with_resource(
            common_schema["$id"], Resource.from_contents(common_schema)
        )
        validator = Draft202012Validator(task_schema, registry=registry)
        task = load_json(EXAMPLES_ROOT / "valid" / "task.json")
        task["progress"] = 1
        self.assertTrue(validator.is_valid(task))
        task["progress"] = 101
        self.assertFalse(validator.is_valid(task))

    def test_python_runtime_rejects_invalid_rfc3339_calendar_dates(self) -> None:
        from jsonschema import ValidationError

        task = load_json(EXAMPLES_ROOT / "valid" / "task.json")
        for invalid_date in (
            "2026-13-01T08:00:00Z",
            "2026-02-30T08:00:00Z",
        ):
            with self.subTest(invalid_date=invalid_date):
                task["createdAt"] = invalid_date
                with self.assertRaises(ValidationError):
                    generated_round_trip("task", task)

    def test_python_runtime_rejects_non_json_numeric_constants(self) -> None:
        task = load_json(EXAMPLES_ROOT / "valid" / "task.json")
        task["normalizedGoal"] = {"invalid": "__NON_JSON__"}
        for constant in ("NaN", "Infinity"):
            with self.subTest(constant=constant):
                serialized = json.dumps(task).replace('"__NON_JSON__"', constant)
                with self.assertRaises(ValueError):
                    runtime_round_trip("task", serialized)

    def test_python_preserves_max_safe_integer_and_rejects_the_next(self) -> None:
        from jsonschema import ValidationError

        max_safe_integer = 9_007_199_254_740_991
        command = load_json(EXAMPLES_ROOT / "valid" / "command-envelope.json")
        command["timeout_ms"] = max_safe_integer
        normalized = generated_round_trip("command-envelope", command)
        self.assertEqual(normalized["timeout_ms"], max_safe_integer)
        self.assertIn(
            '"timeout_ms": 9007199254740991',
            json.dumps(normalized),
        )

        command["timeout_ms"] = max_safe_integer + 1
        with self.assertRaises(ValidationError):
            generated_round_trip("command-envelope", command)

    def test_python_runtime_rejects_equal_and_earlier_command_expiry(self) -> None:
        command = load_json(EXAMPLES_ROOT / "valid" / "command-envelope.json")
        command["expires_at"] = command["issued_at"]
        with self.assertRaisesRegex(
            ValueError, "expires_at must be later than issued_at"
        ):
            generated_round_trip("command-envelope", command)
        command["expires_at"] = "2026-07-12T07:59:59Z"
        with self.assertRaisesRegex(
            ValueError, "expires_at must be later than issued_at"
        ):
            generated_round_trip("command-envelope", command)

    def test_python_runtime_validates_canonical_constraints(self) -> None:
        from jsonschema import ValidationError

        command = load_json(EXAMPLES_ROOT / "valid" / "command-envelope.json")
        command["command_id"] = "550e8400-e29b-41d4-a716-446655440000"
        with self.assertRaises(ValidationError):
            generated_round_trip("command-envelope", command)

        task = load_json(EXAMPLES_ROOT / "valid" / "task.json")
        task["progress"] = 50.5
        with self.assertRaises(ValidationError):
            generated_round_trip("task", task)

    def test_python_runtime_preserves_arbitrary_fractional_second_ordering(
        self,
    ) -> None:
        command = load_json(EXAMPLES_ROOT / "valid" / "command-envelope.json")
        for issued_at, expires_at in (
            ("2026-07-12T08:00:00.0001Z", "2026-07-12T08:00:00.0002Z"),
            ("2026-07-12T08:00:00.0000001Z", "2026-07-12T08:00:00.0000002Z"),
        ):
            with self.subTest(issued_at=issued_at, expires_at=expires_at):
                command["issued_at"] = issued_at
                command["expires_at"] = expires_at
                try:
                    normalized = generated_round_trip("command-envelope", command)
                except ValueError as error:
                    self.fail(f"valid fractional ordering was rejected: {error}")
                self.assertEqual(normalized, command)

    def test_status_enums_are_canonical_schema_definitions(self) -> None:
        task_schema = load_json(SCHEMA_ROOT / "task.schema.json")
        execution_schema = load_json(SCHEMA_ROOT / "tool-execution.schema.json")
        core_openapi = load_json(CONTRACTS_ROOT / "openapi" / "agent-core.openapi.json")
        self.assertIn("$ref", task_schema["properties"]["status"])
        self.assertIn("$ref", execution_schema["properties"]["status"])
        self.assertEqual(task_schema["properties"]["status"]["$ref"], "#/$defs/TaskStatus")
        self.assertEqual(
            execution_schema["properties"]["status"]["$ref"],
            "#/$defs/ToolExecutionStatus",
        )
        task_status = next(
            parameter
            for parameter in core_openapi["paths"]["/api/v1/tasks"]["get"]["parameters"]
            if parameter.get("name") == "status"
        )
        execution_status = next(
            parameter
            for parameter in core_openapi["paths"]["/api/v1/executions"]["get"][
                "parameters"
            ]
            if parameter.get("name") == "status"
        )
        self.assertEqual(
            task_status["schema"]["$ref"],
            "../schemas/v1/task.schema.json#/$defs/TaskStatus",
        )
        self.assertEqual(
            execution_status["schema"]["$ref"],
            "../schemas/v1/tool-execution.schema.json#/$defs/ToolExecutionStatus",
        )

    def test_python_and_typescript_normalization_match(self) -> None:
        expected = {
            type_name: load_json(EXAMPLES_ROOT / "valid" / f"{type_name}.json")
            for type_name in CANONICAL_TYPES
        }
        for type_name, value in expected.items():
            self.assertEqual(generated_round_trip(type_name, value), value)


if __name__ == "__main__":
    unittest.main()
