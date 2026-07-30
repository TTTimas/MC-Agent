// To parse this data:
//
//   import { Convert, ObservationSnapshot } from "./file";
//
//   const observationSnapshot = Convert.toObservationSnapshot(json);
//
// These functions will throw an error if the JSON doesn't
// match the expected interface, even if the JSON is valid.

export interface ObservationSnapshot {
    active_action:  ActiveAction | null;
    agent_id:       string;
    inventory:      Inventory[];
    nearby:         Nearby;
    observed_at:    string;
    pose:           Pose;
    schema_version: SchemaVersion;
    session_id:     string;
    vitals:         Vitals;
    world:          World;
}

export interface ActiveAction {
    started_at: string;
    tool_name:  ToolName;
}

export enum ToolName {
    DigBlock = "dig_block",
    FindBlocks = "find_blocks",
    MoveTo = "move_to",
    MoveToPlayer = "move_to_player",
    ObserveWorld = "observe_world",
    Report = "report",
}

export interface Inventory {
    count:   number;
    item_id: string;
    slot:    number;
}

export interface Nearby {
    block_summary: { [key: string]: number };
    entities:      Entity[];
    players:       Player[];
    truncated:     boolean;
}

export interface Entity {
    id:   string;
    type: string;
}

export interface Player {
    id:   string;
    name: string;
}

export interface Pose {
    pitch: number;
    x:     number;
    y:     number;
    yaw:   number;
    z:     number;
}

export enum SchemaVersion {
    The10 = "1.0",
}

export interface Vitals {
    food:   number;
    health: number;
    oxygen: number;
}

export interface World {
    dimension: string;
    server_id: string;
    time:      number;
    weather:   string;
}

// Converts JSON strings to/from your types
// and asserts the results of JSON.parse at runtime
export class Convert {
    public static toObservationSnapshot(json: string): ObservationSnapshot {
        return cast(JSON.parse(json), r("ObservationSnapshot"));
    }

    public static observationSnapshotToJson(value: ObservationSnapshot): string {
        return JSON.stringify(uncast(value, r("ObservationSnapshot")), null, 2);
    }
}

function invalidValue(typ: any, val: any, key: any, parent: any = ''): never {
    const prettyTyp = prettyTypeName(typ);
    const parentText = parent ? ` on ${parent}` : '';
    const keyText = key ? ` for key "${key}"` : '';
    throw Error(`Invalid value${keyText}${parentText}. Expected ${prettyTyp} but got ${JSON.stringify(val)}`);
}

function prettyTypeName(typ: any): string {
    if (Array.isArray(typ)) {
        if (typ.length === 2 && typ[0] === undefined) {
            return `an optional ${prettyTypeName(typ[1])}`;
        } else {
            return `one of [${typ.map(a => { return prettyTypeName(a); }).join(", ")}]`;
        }
    } else if (typeof typ === "object" && typ.literal !== undefined) {
        return typ.literal;
    } else {
        return typeof typ;
    }
}

function jsonToJSProps(typ: any): any {
    if (typ.jsonToJS === undefined) {
        const map: any = {};
        typ.props.forEach((p: any) => map[p.json] = { key: p.js, typ: p.typ });
        typ.jsonToJS = map;
    }
    return typ.jsonToJS;
}

function jsToJSONProps(typ: any): any {
    if (typ.jsToJSON === undefined) {
        const map: any = {};
        typ.props.forEach((p: any) => map[p.js] = { key: p.json, typ: p.typ });
        typ.jsToJSON = map;
    }
    return typ.jsToJSON;
}

function transform(val: any, typ: any, getProps: any, key: any = '', parent: any = ''): any {
    function transformPrimitive(typ: string, val: any): any {
        if (typeof typ === typeof val) return val;
        return invalidValue(typ, val, key, parent);
    }

    function transformUnion(typs: any[], val: any): any {
        // val must validate against one typ in typs
        const l = typs.length;
        for (let i = 0; i < l; i++) {
            const typ = typs[i];
            try {
                return transform(val, typ, getProps);
            } catch (_) {}
        }
        return invalidValue(typs, val, key, parent);
    }

    function transformEnum(cases: string[], val: any): any {
        if (cases.indexOf(val) !== -1) return val;
        return invalidValue(cases.map(a => { return l(a); }), val, key, parent);
    }

    function transformArray(typ: any, val: any): any {
        // val must be an array with no invalid elements
        if (!Array.isArray(val)) return invalidValue(l("array"), val, key, parent);
        return val.map(el => transform(el, typ, getProps));
    }

    function transformDate(val: any): any {
        if (val === null) {
            return null;
        }
        const d = new Date(val);
        if (isNaN(d.valueOf())) {
            return invalidValue(l("Date"), val, key, parent);
        }
        return d;
    }

    function transformObject(props: { [k: string]: any }, additional: any, val: any): any {
        if (val === null || typeof val !== "object" || Array.isArray(val)) {
            return invalidValue(l(ref || "object"), val, key, parent);
        }
        const result: any = {};
        Object.getOwnPropertyNames(props).forEach(key => {
            const prop = props[key];
            const v = Object.prototype.hasOwnProperty.call(val, key) ? val[key] : undefined;
            result[prop.key] = transform(v, prop.typ, getProps, key, ref);
        });
        Object.getOwnPropertyNames(val).forEach(key => {
            if (!Object.prototype.hasOwnProperty.call(props, key)) {
                result[key] = transform(val[key], additional, getProps, key, ref);
            }
        });
        return result;
    }

    if (typ === "any") return val;
    if (typ === null) {
        if (val === null) return val;
        return invalidValue(typ, val, key, parent);
    }
    if (typ === false) return invalidValue(typ, val, key, parent);
    let ref: any = undefined;
    while (typeof typ === "object" && typ.ref !== undefined) {
        ref = typ.ref;
        typ = typeMap[typ.ref];
    }
    if (Array.isArray(typ)) return transformEnum(typ, val);
    if (typeof typ === "object") {
        return typ.hasOwnProperty("unionMembers") ? transformUnion(typ.unionMembers, val)
            : typ.hasOwnProperty("arrayItems")    ? transformArray(typ.arrayItems, val)
            : typ.hasOwnProperty("props")         ? transformObject(getProps(typ), typ.additional, val)
            : invalidValue(typ, val, key, parent);
    }
    // Numbers can be parsed by Date but shouldn't be.
    if (typ === Date && typeof val !== "number") return transformDate(val);
    return transformPrimitive(typ, val);
}

function cast<T>(val: any, typ: any): T {
    return transform(val, typ, jsonToJSProps);
}

function uncast<T>(val: T, typ: any): any {
    return transform(val, typ, jsToJSONProps);
}

function l(typ: any) {
    return { literal: typ };
}

function a(typ: any) {
    return { arrayItems: typ };
}

function u(...typs: any[]) {
    return { unionMembers: typs };
}

function o(props: any[], additional: any) {
    return { props, additional };
}

function m(additional: any) {
    return { props: [], additional };
}

function r(name: string) {
    return { ref: name };
}

const typeMap: any = {
    "ObservationSnapshot": o([
        { json: "active_action", js: "active_action", typ: u(r("ActiveAction"), null) },
        { json: "agent_id", js: "agent_id", typ: "" },
        { json: "inventory", js: "inventory", typ: a(r("Inventory")) },
        { json: "nearby", js: "nearby", typ: r("Nearby") },
        { json: "observed_at", js: "observed_at", typ: "" },
        { json: "pose", js: "pose", typ: r("Pose") },
        { json: "schema_version", js: "schema_version", typ: r("SchemaVersion") },
        { json: "session_id", js: "session_id", typ: "" },
        { json: "vitals", js: "vitals", typ: r("Vitals") },
        { json: "world", js: "world", typ: r("World") },
    ], false),
    "ActiveAction": o([
        { json: "started_at", js: "started_at", typ: "" },
        { json: "tool_name", js: "tool_name", typ: r("ToolName") },
    ], false),
    "Inventory": o([
        { json: "count", js: "count", typ: 0 },
        { json: "item_id", js: "item_id", typ: "" },
        { json: "slot", js: "slot", typ: 0 },
    ], false),
    "Nearby": o([
        { json: "block_summary", js: "block_summary", typ: m(0) },
        { json: "entities", js: "entities", typ: a(r("Entity")) },
        { json: "players", js: "players", typ: a(r("Player")) },
        { json: "truncated", js: "truncated", typ: true },
    ], false),
    "Entity": o([
        { json: "id", js: "id", typ: "" },
        { json: "type", js: "type", typ: "" },
    ], false),
    "Player": o([
        { json: "id", js: "id", typ: "" },
        { json: "name", js: "name", typ: "" },
    ], false),
    "Pose": o([
        { json: "pitch", js: "pitch", typ: 3.14 },
        { json: "x", js: "x", typ: 3.14 },
        { json: "y", js: "y", typ: 3.14 },
        { json: "yaw", js: "yaw", typ: 3.14 },
        { json: "z", js: "z", typ: 3.14 },
    ], false),
    "Vitals": o([
        { json: "food", js: "food", typ: 3.14 },
        { json: "health", js: "health", typ: 3.14 },
        { json: "oxygen", js: "oxygen", typ: 3.14 },
    ], false),
    "World": o([
        { json: "dimension", js: "dimension", typ: "" },
        { json: "server_id", js: "server_id", typ: "" },
        { json: "time", js: "time", typ: 3.14 },
        { json: "weather", js: "weather", typ: "" },
    ], false),
    "ToolName": [
        "dig_block",
        "find_blocks",
        "move_to",
        "move_to_player",
        "observe_world",
        "report",
    ],
    "SchemaVersion": [
        "1.0",
    ],
};
