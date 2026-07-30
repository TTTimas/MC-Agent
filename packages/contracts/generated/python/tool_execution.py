from enum import Enum
from typing import Optional, Any, TypeVar, Type, cast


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


def from_int(x: Any) -> int:
    assert isinstance(x, int) and not isinstance(x, bool)
    return x


def to_enum(c: Type[EnumT], x: Any) -> EnumT:
    assert isinstance(x, c)
    return x.value


def to_class(c: Type[T], x: Any) -> dict:
    assert isinstance(x, c)
    return cast(Any, x).to_dict()


class Status(Enum):
    CANCELLED = "CANCELLED"
    FAILED = "FAILED"
    REQUESTED = "REQUESTED"
    RUNNING = "RUNNING"
    SUCCEEDED = "SUCCEEDED"


class ToolName(Enum):
    DIG_BLOCK = "dig_block"
    FIND_BLOCKS = "find_blocks"
    MOVE_TO = "move_to"
    MOVE_TO_PLAYER = "move_to_player"
    OBSERVE_WORLD = "observe_world"
    REPORT = "report"


class ToolExecution:
    command_id: Optional[str]
    error_code: Optional[str]
    id: str
    latency_ms: Optional[int]
    status: Status
    task_step_id: str
    tool_name: ToolName

    def __init__(self, command_id: Optional[str], error_code: Optional[str], id: str, latency_ms: Optional[int], status: Status, task_step_id: str, tool_name: ToolName) -> None:
        self.command_id = command_id
        self.error_code = error_code
        self.id = id
        self.latency_ms = latency_ms
        self.status = status
        self.task_step_id = task_step_id
        self.tool_name = tool_name

    @staticmethod
    def from_dict(obj: Any) -> 'ToolExecution':
        assert isinstance(obj, dict)
        command_id = from_union([from_str, from_none], obj.get("commandId"))
        error_code = from_union([from_str, from_none], obj.get("errorCode"))
        id = from_str(obj.get("id"))
        latency_ms = from_union([from_int, from_none], obj.get("latencyMs"))
        status = Status(obj.get("status"))
        task_step_id = from_str(obj.get("taskStepId"))
        tool_name = ToolName(obj.get("toolName"))
        return ToolExecution(command_id, error_code, id, latency_ms, status, task_step_id, tool_name)

    def to_dict(self) -> dict:
        result: dict = {}
        if self.command_id is not None:
            result["commandId"] = from_union([from_str, from_none], self.command_id)
        if self.error_code is not None:
            result["errorCode"] = from_union([from_str, from_none], self.error_code)
        result["id"] = from_str(self.id)
        if self.latency_ms is not None:
            result["latencyMs"] = from_union([from_int, from_none], self.latency_ms)
        result["status"] = to_enum(Status, self.status)
        result["taskStepId"] = from_str(self.task_step_id)
        result["toolName"] = to_enum(ToolName, self.tool_name)
        return result


def tool_execution_from_dict(s: Any) -> ToolExecution:
    return ToolExecution.from_dict(s)


def tool_execution_to_dict(x: ToolExecution) -> Any:
    return to_class(ToolExecution, x)
