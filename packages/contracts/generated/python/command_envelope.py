from enum import Enum
from typing import Dict, Any, TypeVar, Callable, Type, cast


T = TypeVar("T")
EnumT = TypeVar("EnumT", bound=Enum)


def from_str(x: Any) -> str:
    assert isinstance(x, str)
    return x


def from_dict(f: Callable[[Any], T], x: Any) -> Dict[str, T]:
    assert isinstance(x, dict)
    return { k: f(v) for (k, v) in x.items() }


def from_int(x: Any) -> int:
    assert isinstance(x, int) and not isinstance(x, bool)
    return x


def to_enum(c: Type[EnumT], x: Any) -> EnumT:
    assert isinstance(x, c)
    return x.value


def to_class(c: Type[T], x: Any) -> dict:
    assert isinstance(x, c)
    return cast(Any, x).to_dict()


class SchemaVersion(Enum):
    THE_10 = "1.0"


class TypeEnum(Enum):
    DIG_BLOCK = "dig_block"
    FIND_BLOCKS = "find_blocks"
    MOVE_TO = "move_to"
    MOVE_TO_PLAYER = "move_to_player"
    OBSERVE_WORLD = "observe_world"
    REPORT = "report"


class CommandEnvelope:
    agent_id: str
    command_id: str
    correlation_id: str
    expires_at: str
    issued_at: str
    parameters: Dict[str, Any]
    schema_version: SchemaVersion
    task_id: str
    timeout_ms: int
    type: TypeEnum

    def __init__(self, agent_id: str, command_id: str, correlation_id: str, expires_at: str, issued_at: str, parameters: Dict[str, Any], schema_version: SchemaVersion, task_id: str, timeout_ms: int, type: TypeEnum) -> None:
        self.agent_id = agent_id
        self.command_id = command_id
        self.correlation_id = correlation_id
        self.expires_at = expires_at
        self.issued_at = issued_at
        self.parameters = parameters
        self.schema_version = schema_version
        self.task_id = task_id
        self.timeout_ms = timeout_ms
        self.type = type

    @staticmethod
    def from_dict(obj: Any) -> 'CommandEnvelope':
        assert isinstance(obj, dict)
        agent_id = from_str(obj.get("agent_id"))
        command_id = from_str(obj.get("command_id"))
        correlation_id = from_str(obj.get("correlation_id"))
        expires_at = from_str(obj.get("expires_at"))
        issued_at = from_str(obj.get("issued_at"))
        parameters = from_dict(lambda x: x, obj.get("parameters"))
        schema_version = SchemaVersion(obj.get("schema_version"))
        task_id = from_str(obj.get("task_id"))
        timeout_ms = from_int(obj.get("timeout_ms"))
        type = TypeEnum(obj.get("type"))
        return CommandEnvelope(agent_id, command_id, correlation_id, expires_at, issued_at, parameters, schema_version, task_id, timeout_ms, type)

    def to_dict(self) -> dict:
        result: dict = {}
        result["agent_id"] = from_str(self.agent_id)
        result["command_id"] = from_str(self.command_id)
        result["correlation_id"] = from_str(self.correlation_id)
        result["expires_at"] = from_str(self.expires_at)
        result["issued_at"] = from_str(self.issued_at)
        result["parameters"] = from_dict(lambda x: x, self.parameters)
        result["schema_version"] = to_enum(SchemaVersion, self.schema_version)
        result["task_id"] = from_str(self.task_id)
        result["timeout_ms"] = from_int(self.timeout_ms)
        result["type"] = to_enum(TypeEnum, self.type)
        return result


def command_envelope_from_dict(s: Any) -> CommandEnvelope:
    return CommandEnvelope.from_dict(s)


def command_envelope_to_dict(x: CommandEnvelope) -> Any:
    return to_class(CommandEnvelope, x)
