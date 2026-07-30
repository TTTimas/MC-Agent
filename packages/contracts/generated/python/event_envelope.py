from enum import Enum
from typing import Optional, Dict, Any, TypeVar, Callable, Type, cast


T = TypeVar("T")
EnumT = TypeVar("EnumT", bound=Enum)


def from_str(x: Any) -> str:
    assert isinstance(x, str)
    return x


def from_none(x: Any) -> Any:
    assert x is None
    return x


def from_union(fs, x):
    for f in fs:
        try:
            return f(x)
        except:
            pass
    assert False


def from_dict(f: Callable[[Any], T], x: Any) -> Dict[str, T]:
    assert isinstance(x, dict)
    return { k: f(v) for (k, v) in x.items() }


def to_enum(c: Type[EnumT], x: Any) -> EnumT:
    assert isinstance(x, c)
    return x.value


def to_class(c: Type[T], x: Any) -> dict:
    assert isinstance(x, c)
    return cast(Any, x).to_dict()


class SchemaVersion(Enum):
    THE_10 = "1.0"


class EventEnvelope:
    agent_id: str
    command_id: Optional[str]
    correlation_id: str
    event_id: str
    occurred_at: str
    payload: Dict[str, Any]
    schema_version: SchemaVersion
    session_id: str
    task_id: Optional[str]
    type: str

    def __init__(self, agent_id: str, command_id: Optional[str], correlation_id: str, event_id: str, occurred_at: str, payload: Dict[str, Any], schema_version: SchemaVersion, session_id: str, task_id: Optional[str], type: str) -> None:
        self.agent_id = agent_id
        self.command_id = command_id
        self.correlation_id = correlation_id
        self.event_id = event_id
        self.occurred_at = occurred_at
        self.payload = payload
        self.schema_version = schema_version
        self.session_id = session_id
        self.task_id = task_id
        self.type = type

    @staticmethod
    def from_dict(obj: Any) -> 'EventEnvelope':
        assert isinstance(obj, dict)
        agent_id = from_str(obj.get("agent_id"))
        command_id = from_union([from_str, from_none], obj.get("command_id"))
        correlation_id = from_str(obj.get("correlation_id"))
        event_id = from_str(obj.get("event_id"))
        occurred_at = from_str(obj.get("occurred_at"))
        payload = from_dict(lambda x: x, obj.get("payload"))
        schema_version = SchemaVersion(obj.get("schema_version"))
        session_id = from_str(obj.get("session_id"))
        task_id = from_union([from_str, from_none], obj.get("task_id"))
        type = from_str(obj.get("type"))
        return EventEnvelope(agent_id, command_id, correlation_id, event_id, occurred_at, payload, schema_version, session_id, task_id, type)

    def to_dict(self) -> dict:
        result: dict = {}
        result["agent_id"] = from_str(self.agent_id)
        if self.command_id is not None:
            result["command_id"] = from_union([from_str, from_none], self.command_id)
        result["correlation_id"] = from_str(self.correlation_id)
        result["event_id"] = from_str(self.event_id)
        result["occurred_at"] = from_str(self.occurred_at)
        result["payload"] = from_dict(lambda x: x, self.payload)
        result["schema_version"] = to_enum(SchemaVersion, self.schema_version)
        result["session_id"] = from_str(self.session_id)
        if self.task_id is not None:
            result["task_id"] = from_union([from_str, from_none], self.task_id)
        result["type"] = from_str(self.type)
        return result


def event_envelope_from_dict(s: Any) -> EventEnvelope:
    return EventEnvelope.from_dict(s)


def event_envelope_to_dict(x: EventEnvelope) -> Any:
    return to_class(EventEnvelope, x)
