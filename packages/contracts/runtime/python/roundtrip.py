"""Runtime JSON validation and generated-model round trips for v1 contracts."""

from __future__ import annotations

import importlib.util
import json
import re
import sys
from pathlib import Path
from types import ModuleType
from typing import NoReturn

from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource


CONTRACTS_ROOT = Path(__file__).resolve().parents[2]
SCHEMA_ROOT = CONTRACTS_ROOT / "schemas" / "v1"
GENERATED_ROOT = CONTRACTS_ROOT / "generated" / "python"
TYPE_NAMES = frozenset(
    {
        "command-envelope",
        "event-envelope",
        "observation-snapshot",
        "task",
        "task-step",
        "tool-execution",
        "error-response",
    }
)


def _load_json(path: Path) -> object:
    return json.loads(path.read_text(encoding="utf-8"))


def _reject_json_constant(value: str) -> NoReturn:
    raise ValueError(f"invalid JSON constant: {value}")


def _parse_serialized(serialized: str) -> object:
    return json.loads(serialized, parse_constant=_reject_json_constant)


def _schema_registry() -> Registry:
    resources = {}
    for schema_path in SCHEMA_ROOT.glob("*.schema.json"):
        schema = _load_json(schema_path)
        resources[schema["$id"]] = Resource.from_contents(schema)
    return Registry().with_resources(resources.items())


REGISTRY = _schema_registry()


def _load_generated(type_name: str) -> ModuleType:
    snake_name = type_name.replace("-", "_")
    path = GENERATED_ROOT / f"{snake_name}.py"
    module_name = f"mc_agent_contracts_generated_{snake_name}"
    spec = importlib.util.spec_from_file_location(module_name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load generated model: {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    spec.loader.exec_module(module)
    return module


def _validate(type_name: str, value: object) -> None:
    schema = _load_json(SCHEMA_ROOT / f"{type_name}.schema.json")
    Draft202012Validator(
        schema,
        registry=REGISTRY,
        format_checker=FormatChecker(),
    ).validate(value)


def _generated_round_trip(type_name: str, value: object) -> object:
    module = _load_generated(type_name)
    function_prefix = type_name.replace("-", "_")
    decoded = getattr(module, f"{function_prefix}_from_dict")(value)
    return getattr(module, f"{function_prefix}_to_dict")(decoded)


def _utc_timestamp_parts(value: str) -> tuple[str, str]:
    match = re.fullmatch(
        (
            r"(\d{4}-\d{2}-\d{2})[Tt](\d{2}:\d{2}:\d{2})"
            r"(?:\.(\d+))?Z"
        ),
        value,
    )
    if match is None:
        raise ValueError("UTC timestamps must use canonical RFC 3339 syntax")
    second = f"{match.group(1)}T{match.group(2)}"
    return second, match.group(3) or ""


def _compare_utc_timestamps(left: str, right: str) -> int:
    left_second, left_fraction = _utc_timestamp_parts(left)
    right_second, right_fraction = _utc_timestamp_parts(right)
    if left_second != right_second:
        return -1 if left_second < right_second else 1

    precision = max(len(left_fraction), len(right_fraction))
    normalized_left = left_fraction.ljust(precision, "0")
    normalized_right = right_fraction.ljust(precision, "0")
    if normalized_left == normalized_right:
        return 0
    return -1 if normalized_left < normalized_right else 1


def parse_command_envelope(serialized: str) -> object:
    value = _parse_serialized(serialized)
    _validate("command-envelope", value)
    normalized = _generated_round_trip("command-envelope", value)
    if (
        _compare_utc_timestamps(
            normalized["expires_at"], normalized["issued_at"]
        )
        <= 0
    ):
        raise ValueError("expires_at must be later than issued_at")
    return normalized


def round_trip(type_name: str, serialized: str) -> object:
    if type_name not in TYPE_NAMES:
        raise ValueError(f"unsupported canonical type: {type_name}")
    if type_name == "command-envelope":
        return parse_command_envelope(serialized)
    value = _parse_serialized(serialized)
    _validate(type_name, value)
    return _generated_round_trip(type_name, value)
