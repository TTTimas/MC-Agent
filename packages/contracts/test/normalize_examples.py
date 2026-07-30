"""Emit Python-generated round trips for cross-runtime comparison."""

from __future__ import annotations

import json
import sys
import importlib.util
from pathlib import Path


CONTRACTS_ROOT = Path(__file__).resolve().parents[1]
TYPE_NAMES = (
    "command-envelope",
    "event-envelope",
    "observation-snapshot",
    "task",
    "task-step",
    "tool-execution",
    "error-response",
)


def load_runtime():
    path = CONTRACTS_ROOT / "runtime" / "python" / "roundtrip.py"
    spec = importlib.util.spec_from_file_location("mc_agent_contracts_runtime", path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load generated model: {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def main() -> None:
    normalized = {}
    runtime = load_runtime()
    for type_name in TYPE_NAMES:
        value = json.loads(
            (
                CONTRACTS_ROOT / "examples" / "v1" / "valid" / f"{type_name}.json"
            ).read_text(encoding="utf-8")
        )
        normalized[type_name] = runtime.round_trip(type_name, json.dumps(value))
    print(json.dumps(normalized, sort_keys=True, separators=(",", ":")))


if __name__ == "__main__":
    main()
