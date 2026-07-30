from typing import Any, Optional, Dict, TypeVar, Callable, Type, cast
from enum import Enum


T = TypeVar("T")
EnumT = TypeVar("EnumT", bound=Enum)


def from_str(x: Any) -> str:
    assert isinstance(x, str)
    return x


def from_int(x: Any) -> int:
    assert isinstance(x, int) and not isinstance(x, bool)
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


def to_class(c: Type[T], x: Any) -> dict:
    assert isinstance(x, c)
    return cast(Any, x).to_dict()


def to_enum(c: Type[EnumT], x: Any) -> EnumT:
    assert isinstance(x, c)
    return x.value


class Budget:
    deadline: str
    max_planning_loops: int
    max_tool_calls: int

    def __init__(self, deadline: str, max_planning_loops: int, max_tool_calls: int) -> None:
        self.deadline = deadline
        self.max_planning_loops = max_planning_loops
        self.max_tool_calls = max_tool_calls

    @staticmethod
    def from_dict(obj: Any) -> 'Budget':
        assert isinstance(obj, dict)
        deadline = from_str(obj.get("deadline"))
        max_planning_loops = from_int(obj.get("maxPlanningLoops"))
        max_tool_calls = from_int(obj.get("maxToolCalls"))
        return Budget(deadline, max_planning_loops, max_tool_calls)

    def to_dict(self) -> dict:
        result: dict = {}
        result["deadline"] = from_str(self.deadline)
        result["maxPlanningLoops"] = from_int(self.max_planning_loops)
        result["maxToolCalls"] = from_int(self.max_tool_calls)
        return result


class Status(Enum):
    CANCELLED = "CANCELLED"
    FAILED = "FAILED"
    PLANNING = "PLANNING"
    RECEIVED = "RECEIVED"
    RUNNING = "RUNNING"
    SUCCEEDED = "SUCCEEDED"


class Task:
    agent_id: str
    budget: Budget
    completed_at: Optional[str]
    created_at: str
    failure_code: Optional[str]
    goal: str
    id: str
    normalized_goal: Dict[str, Any]
    player_id: str
    progress: int
    started_at: Optional[str]
    status: Status
    version: int

    def __init__(self, agent_id: str, budget: Budget, completed_at: Optional[str], created_at: str, failure_code: Optional[str], goal: str, id: str, normalized_goal: Dict[str, Any], player_id: str, progress: int, started_at: Optional[str], status: Status, version: int) -> None:
        self.agent_id = agent_id
        self.budget = budget
        self.completed_at = completed_at
        self.created_at = created_at
        self.failure_code = failure_code
        self.goal = goal
        self.id = id
        self.normalized_goal = normalized_goal
        self.player_id = player_id
        self.progress = progress
        self.started_at = started_at
        self.status = status
        self.version = version

    @staticmethod
    def from_dict(obj: Any) -> 'Task':
        assert isinstance(obj, dict)
        agent_id = from_str(obj.get("agentId"))
        budget = Budget.from_dict(obj.get("budget"))
        completed_at = from_union([from_str, from_none], obj.get("completedAt"))
        created_at = from_str(obj.get("createdAt"))
        failure_code = from_union([from_str, from_none], obj.get("failureCode"))
        goal = from_str(obj.get("goal"))
        id = from_str(obj.get("id"))
        normalized_goal = from_dict(lambda x: x, obj.get("normalizedGoal"))
        player_id = from_str(obj.get("playerId"))
        progress = from_int(obj.get("progress"))
        started_at = from_union([from_str, from_none], obj.get("startedAt"))
        status = Status(obj.get("status"))
        version = from_int(obj.get("version"))
        return Task(agent_id, budget, completed_at, created_at, failure_code, goal, id, normalized_goal, player_id, progress, started_at, status, version)

    def to_dict(self) -> dict:
        result: dict = {}
        result["agentId"] = from_str(self.agent_id)
        result["budget"] = to_class(Budget, self.budget)
        if self.completed_at is not None:
            result["completedAt"] = from_union([from_str, from_none], self.completed_at)
        result["createdAt"] = from_str(self.created_at)
        if self.failure_code is not None:
            result["failureCode"] = from_union([from_str, from_none], self.failure_code)
        result["goal"] = from_str(self.goal)
        result["id"] = from_str(self.id)
        result["normalizedGoal"] = from_dict(lambda x: x, self.normalized_goal)
        result["playerId"] = from_str(self.player_id)
        result["progress"] = from_int(self.progress)
        if self.started_at is not None:
            result["startedAt"] = from_union([from_str, from_none], self.started_at)
        result["status"] = to_enum(Status, self.status)
        result["version"] = from_int(self.version)
        return result


def task_from_dict(s: Any) -> Task:
    return Task.from_dict(s)


def task_to_dict(x: Task) -> Any:
    return to_class(Task, x)
