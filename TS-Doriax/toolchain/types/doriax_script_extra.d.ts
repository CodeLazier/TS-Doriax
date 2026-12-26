// Doriax Lua script property metadata types for TS-Doriax.
// Matches editor/util/ProjectUtils.cpp parseLuaPropertiesTable() in Doriax.

import type { Vector2, Vector3, Vector4 } from "./doriax_tstl";

declare module "./doriax_tstl" {
    export type ScriptPropertyTypeName =
        | "bool"
        | "boolean"
        | "int"
        | "integer"
        | "float"
        | "number"
        | "string"
        | "vector2"
        | "vec2"
        | "vector3"
        | "vec3"
        | "vector4"
        | "vec4"
        | "color3"
        | "color4"
        | "entity"
        | "entitypointer"
        | "pointer"
        | (string & {});

    export type ScriptPropertyDefaultValue =
        | boolean
        | number
        | string
        | Vector2
        | Vector3
        | Vector4
        | [number, number]
        | [number, number, number]
        | [number, number, number, number];

    export interface LuaScriptProperty {
        /** Script field name (or method name when button = true). */
        name: string;
        /** Optional label displayed in the Properties window. */
        displayName?: string;
        /** Property type recognized by the Doriax editor. */
        type?: ScriptPropertyTypeName;
        /** Default value shown in the Properties window. */
        default?: ScriptPropertyDefaultValue;
        /** Dropdown options for int (1-based index) or string properties. */
        options?: string[];
        /** When true, renders an inspector button that invokes this[name](). */
        button?: boolean;
    }

    export interface LuaScript {
        /** Optional inspector property declarations read by the Doriax editor. */
        properties?: LuaScriptProperty[];
        /** Called when the script instance starts in Play / exported runtime. */
        init?(): void;
        /** Optional per-frame update callback when registered via RegisterEngineEvent. */
        onUpdate?(): void;
    }
}
