from enum import Enum
from typing import Any, Dict, List, Optional, TypeVar, Type, Callable, cast


T = TypeVar("T")
EnumT = TypeVar("EnumT", bound=Enum)


def from_str(x: Any) -> str:
    assert isinstance(x, str)
    return x


def to_enum(c: Type[EnumT], x: Any) -> EnumT:
    assert isinstance(x, c)
    return x.value


def from_int(x: Any) -> int:
    assert isinstance(x, int) and not isinstance(x, bool)
    return x


def from_dict(f: Callable[[Any], T], x: Any) -> Dict[str, T]:
    assert isinstance(x, dict)
    return { k: f(v) for (k, v) in x.items() }


def from_list(f: Callable[[Any], T], x: Any) -> List[T]:
    assert isinstance(x, list)
    return [f(y) for y in x]


def from_bool(x: Any) -> bool:
    assert isinstance(x, bool)
    return x


def to_class(c: Type[T], x: Any) -> dict:
    assert isinstance(x, c)
    return cast(Any, x).to_dict()


def from_float(x: Any) -> float:
    assert isinstance(x, (float, int)) and not isinstance(x, bool)
    return float(x)


def to_float(x: Any) -> float:
    assert isinstance(x, (int, float))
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


class ToolName(Enum):
    DIG_BLOCK = "dig_block"
    FIND_BLOCKS = "find_blocks"
    MOVE_TO = "move_to"
    MOVE_TO_PLAYER = "move_to_player"
    OBSERVE_WORLD = "observe_world"
    REPORT = "report"


class ActiveAction:
    started_at: str
    tool_name: ToolName

    def __init__(self, started_at: str, tool_name: ToolName) -> None:
        self.started_at = started_at
        self.tool_name = tool_name

    @staticmethod
    def from_dict(obj: Any) -> 'ActiveAction':
        assert isinstance(obj, dict)
        started_at = from_str(obj.get("started_at"))
        tool_name = ToolName(obj.get("tool_name"))
        return ActiveAction(started_at, tool_name)

    def to_dict(self) -> dict:
        result: dict = {}
        result["started_at"] = from_str(self.started_at)
        result["tool_name"] = to_enum(ToolName, self.tool_name)
        return result


class Inventory:
    count: int
    item_id: str
    slot: int

    def __init__(self, count: int, item_id: str, slot: int) -> None:
        self.count = count
        self.item_id = item_id
        self.slot = slot

    @staticmethod
    def from_dict(obj: Any) -> 'Inventory':
        assert isinstance(obj, dict)
        count = from_int(obj.get("count"))
        item_id = from_str(obj.get("item_id"))
        slot = from_int(obj.get("slot"))
        return Inventory(count, item_id, slot)

    def to_dict(self) -> dict:
        result: dict = {}
        result["count"] = from_int(self.count)
        result["item_id"] = from_str(self.item_id)
        result["slot"] = from_int(self.slot)
        return result


class Entity:
    id: str
    type: str

    def __init__(self, id: str, type: str) -> None:
        self.id = id
        self.type = type

    @staticmethod
    def from_dict(obj: Any) -> 'Entity':
        assert isinstance(obj, dict)
        id = from_str(obj.get("id"))
        type = from_str(obj.get("type"))
        return Entity(id, type)

    def to_dict(self) -> dict:
        result: dict = {}
        result["id"] = from_str(self.id)
        result["type"] = from_str(self.type)
        return result


class Player:
    id: str
    name: str

    def __init__(self, id: str, name: str) -> None:
        self.id = id
        self.name = name

    @staticmethod
    def from_dict(obj: Any) -> 'Player':
        assert isinstance(obj, dict)
        id = from_str(obj.get("id"))
        name = from_str(obj.get("name"))
        return Player(id, name)

    def to_dict(self) -> dict:
        result: dict = {}
        result["id"] = from_str(self.id)
        result["name"] = from_str(self.name)
        return result


class Nearby:
    block_summary: Dict[str, int]
    entities: List[Entity]
    players: List[Player]
    truncated: bool

    def __init__(self, block_summary: Dict[str, int], entities: List[Entity], players: List[Player], truncated: bool) -> None:
        self.block_summary = block_summary
        self.entities = entities
        self.players = players
        self.truncated = truncated

    @staticmethod
    def from_dict(obj: Any) -> 'Nearby':
        assert isinstance(obj, dict)
        block_summary = from_dict(from_int, obj.get("block_summary"))
        entities = from_list(Entity.from_dict, obj.get("entities"))
        players = from_list(Player.from_dict, obj.get("players"))
        truncated = from_bool(obj.get("truncated"))
        return Nearby(block_summary, entities, players, truncated)

    def to_dict(self) -> dict:
        result: dict = {}
        result["block_summary"] = from_dict(from_int, self.block_summary)
        result["entities"] = from_list(lambda x: to_class(Entity, x), self.entities)
        result["players"] = from_list(lambda x: to_class(Player, x), self.players)
        result["truncated"] = from_bool(self.truncated)
        return result


class Pose:
    pitch: float
    x: float
    y: float
    yaw: float
    z: float

    def __init__(self, pitch: float, x: float, y: float, yaw: float, z: float) -> None:
        self.pitch = pitch
        self.x = x
        self.y = y
        self.yaw = yaw
        self.z = z

    @staticmethod
    def from_dict(obj: Any) -> 'Pose':
        assert isinstance(obj, dict)
        pitch = from_float(obj.get("pitch"))
        x = from_float(obj.get("x"))
        y = from_float(obj.get("y"))
        yaw = from_float(obj.get("yaw"))
        z = from_float(obj.get("z"))
        return Pose(pitch, x, y, yaw, z)

    def to_dict(self) -> dict:
        result: dict = {}
        result["pitch"] = to_float(self.pitch)
        result["x"] = to_float(self.x)
        result["y"] = to_float(self.y)
        result["yaw"] = to_float(self.yaw)
        result["z"] = to_float(self.z)
        return result


class SchemaVersion(Enum):
    THE_10 = "1.0"


class Vitals:
    food: float
    health: float
    oxygen: float

    def __init__(self, food: float, health: float, oxygen: float) -> None:
        self.food = food
        self.health = health
        self.oxygen = oxygen

    @staticmethod
    def from_dict(obj: Any) -> 'Vitals':
        assert isinstance(obj, dict)
        food = from_float(obj.get("food"))
        health = from_float(obj.get("health"))
        oxygen = from_float(obj.get("oxygen"))
        return Vitals(food, health, oxygen)

    def to_dict(self) -> dict:
        result: dict = {}
        result["food"] = to_float(self.food)
        result["health"] = to_float(self.health)
        result["oxygen"] = to_float(self.oxygen)
        return result


class World:
    dimension: str
    server_id: str
    time: float
    weather: str

    def __init__(self, dimension: str, server_id: str, time: float, weather: str) -> None:
        self.dimension = dimension
        self.server_id = server_id
        self.time = time
        self.weather = weather

    @staticmethod
    def from_dict(obj: Any) -> 'World':
        assert isinstance(obj, dict)
        dimension = from_str(obj.get("dimension"))
        server_id = from_str(obj.get("server_id"))
        time = from_float(obj.get("time"))
        weather = from_str(obj.get("weather"))
        return World(dimension, server_id, time, weather)

    def to_dict(self) -> dict:
        result: dict = {}
        result["dimension"] = from_str(self.dimension)
        result["server_id"] = from_str(self.server_id)
        result["time"] = to_float(self.time)
        result["weather"] = from_str(self.weather)
        return result


class ObservationSnapshot:
    active_action: Optional[ActiveAction]
    agent_id: str
    inventory: List[Inventory]
    nearby: Nearby
    observed_at: str
    pose: Pose
    schema_version: SchemaVersion
    session_id: str
    vitals: Vitals
    world: World

    def __init__(self, active_action: Optional[ActiveAction], agent_id: str, inventory: List[Inventory], nearby: Nearby, observed_at: str, pose: Pose, schema_version: SchemaVersion, session_id: str, vitals: Vitals, world: World) -> None:
        self.active_action = active_action
        self.agent_id = agent_id
        self.inventory = inventory
        self.nearby = nearby
        self.observed_at = observed_at
        self.pose = pose
        self.schema_version = schema_version
        self.session_id = session_id
        self.vitals = vitals
        self.world = world

    @staticmethod
    def from_dict(obj: Any) -> 'ObservationSnapshot':
        assert isinstance(obj, dict)
        active_action = from_union([from_none, ActiveAction.from_dict], obj.get("active_action"))
        agent_id = from_str(obj.get("agent_id"))
        inventory = from_list(Inventory.from_dict, obj.get("inventory"))
        nearby = Nearby.from_dict(obj.get("nearby"))
        observed_at = from_str(obj.get("observed_at"))
        pose = Pose.from_dict(obj.get("pose"))
        schema_version = SchemaVersion(obj.get("schema_version"))
        session_id = from_str(obj.get("session_id"))
        vitals = Vitals.from_dict(obj.get("vitals"))
        world = World.from_dict(obj.get("world"))
        return ObservationSnapshot(active_action, agent_id, inventory, nearby, observed_at, pose, schema_version, session_id, vitals, world)

    def to_dict(self) -> dict:
        result: dict = {}
        result["active_action"] = from_union([from_none, lambda x: to_class(ActiveAction, x)], self.active_action)
        result["agent_id"] = from_str(self.agent_id)
        result["inventory"] = from_list(lambda x: to_class(Inventory, x), self.inventory)
        result["nearby"] = to_class(Nearby, self.nearby)
        result["observed_at"] = from_str(self.observed_at)
        result["pose"] = to_class(Pose, self.pose)
        result["schema_version"] = to_enum(SchemaVersion, self.schema_version)
        result["session_id"] = from_str(self.session_id)
        result["vitals"] = to_class(Vitals, self.vitals)
        result["world"] = to_class(World, self.world)
        return result


def observation_snapshot_from_dict(s: Any) -> ObservationSnapshot:
    return ObservationSnapshot.from_dict(s)


def observation_snapshot_to_dict(x: ObservationSnapshot) -> Any:
    return to_class(ObservationSnapshot, x)
