from enum import Enum
from typing import Any, TypeVar, Type, cast


T = TypeVar("T")
EnumT = TypeVar("EnumT", bound=Enum)


def from_int(x: Any) -> int:
    assert isinstance(x, int) and not isinstance(x, bool)
    return x


def from_str(x: Any) -> str:
    assert isinstance(x, str)
    return x


def to_enum(c: Type[EnumT], x: Any) -> EnumT:
    assert isinstance(x, c)
    return x.value


def to_class(c: Type[T], x: Any) -> dict:
    assert isinstance(x, c)
    return cast(Any, x).to_dict()


class Kind(Enum):
    DIG = "DIG"
    MOVE = "MOVE"
    OBSERVE = "OBSERVE"
    REPORT = "REPORT"
    SEARCH = "SEARCH"


class Status(Enum):
    CANCELLED = "CANCELLED"
    FAILED = "FAILED"
    PENDING = "PENDING"
    RUNNING = "RUNNING"
    SUCCEEDED = "SUCCEEDED"


class TaskStep:
    attempt: int
    description: str
    id: str
    kind: Kind
    sequence: int
    status: Status
    task_id: str

    def __init__(self, attempt: int, description: str, id: str, kind: Kind, sequence: int, status: Status, task_id: str) -> None:
        self.attempt = attempt
        self.description = description
        self.id = id
        self.kind = kind
        self.sequence = sequence
        self.status = status
        self.task_id = task_id

    @staticmethod
    def from_dict(obj: Any) -> 'TaskStep':
        assert isinstance(obj, dict)
        attempt = from_int(obj.get("attempt"))
        description = from_str(obj.get("description"))
        id = from_str(obj.get("id"))
        kind = Kind(obj.get("kind"))
        sequence = from_int(obj.get("sequence"))
        status = Status(obj.get("status"))
        task_id = from_str(obj.get("taskId"))
        return TaskStep(attempt, description, id, kind, sequence, status, task_id)

    def to_dict(self) -> dict:
        result: dict = {}
        result["attempt"] = from_int(self.attempt)
        result["description"] = from_str(self.description)
        result["id"] = from_str(self.id)
        result["kind"] = to_enum(Kind, self.kind)
        result["sequence"] = from_int(self.sequence)
        result["status"] = to_enum(Status, self.status)
        result["taskId"] = from_str(self.task_id)
        return result


def task_step_from_dict(s: Any) -> TaskStep:
    return TaskStep.from_dict(s)


def task_step_to_dict(x: TaskStep) -> Any:
    return to_class(TaskStep, x)
