#!/usr/bin/env python3
"""
Convert the generated Doriax Lua API stubs and engine_api_suggestions.h into a
TypeScriptToLua module.

This is not a TypeScript runtime for Doriax. The generated module only describes
and aliases globals that already exist in the Doriax Lua environment. Imported
class names are module-scoped, so `new Object(...)` does not mean the
ECMAScript Object, and @customConstructor Object makes it emit the existing Lua
`Object(...)` call.

Usage:
    python generate_tstl_declarations.py <engine_api_suggestions.h> \
        <doriax.lua> <doriax_tstl.d.ts> <doriax_tstl.lua>

The Lua file supplies classes, fields, methods, constructors, enums and
---@operator annotations. The header supplies the static-property set: LuaLS
cannot mark a field as static, but the editor header's
getEngineStaticProperties() can.

---@operator lines become TSTL operator maps (LuaAdditionMethod and the rest).
v.add(other) type-checks as a call and compiles to v + other. The methods are
not injected into the Lua metatable.
"""

from __future__ import annotations

import os
import re
import sys
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Tuple


# ---------------------------------------------------------------------------
# Small parsed model
# ---------------------------------------------------------------------------


@dataclass
class TstlParam:
    name: str
    type: str
    optional: bool = False


@dataclass
class TstlCallable:
    name: str
    params: List[TstlParam]
    returns: str
    static: bool = False


@dataclass
class TstlField:
    name: str
    type: str
    readonly: bool = False
    docs: List[str] = field(default_factory=list)


@dataclass
class TstlOperator:
    """A single ---@operator entry; operand is empty for unary operators."""
    name: str
    operand: str
    returns: str


@dataclass
class TstlClass:
    name: str
    base: str = ""
    docs: List[str] = field(default_factory=list)
    fields: List[TstlField] = field(default_factory=list)
    methods: List[TstlCallable] = field(default_factory=list)
    constructors: List[List[TstlParam]] = field(default_factory=list)
    operators: List[TstlOperator] = field(default_factory=list)
    has_value: bool = False


@dataclass
class TstlEnum:
    name: str
    docs: List[str] = field(default_factory=list)
    members: List[Tuple[str, int]] = field(default_factory=list)


@dataclass
class TstlFunction:
    name: str
    params: List[TstlParam]
    returns: str
    docs: List[str] = field(default_factory=list)


# ---------------------------------------------------------------------------
# LuaLS annotation parsing
# ---------------------------------------------------------------------------

CLASS_RE = re.compile(r"^---@class\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*:\s*([A-Za-z_][A-Za-z0-9_]*))?\s*$")
ENUM_RE = re.compile(r"^---@enum\s+([A-Za-z_][A-Za-z0-9_]*)\s*$")
ALIAS_RE = re.compile(r"^---@alias\s+([A-Za-z_][A-Za-z0-9_]*)\s+(.+)$")
FIELD_RE = re.compile(r"^---@field\s+(.+)$")
PARAM_RE = re.compile(r"^---@param\s+(\S+?)(\?)?\s+(.+)$")
RETURN_RE = re.compile(r"^---@return\s+(.+)$")
OVERLOAD_RE = re.compile(r"^---@overload\s+fun\((.*)\)\s*:\s*([A-Za-z_][A-Za-z0-9_]*)\s*$")
FUNCTION_RE = re.compile(r"^function\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*([:.])\s*([A-Za-z_][A-Za-z0-9_]*))?\s*\((.*)\)\s*end\s*$")
ENUM_BODY_RE = re.compile(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(-?\d+)\s*,?\s*$")
# ---@operator add(Vector3): Vector3    ---@operator unm: Vector3
OPERATOR_RE = re.compile(
    r"^---@operator\s+([A-Za-z_][A-Za-z0-9_]*)(?:\((.*)\))?\s*:\s*(.+)$"
)


def _strip_comment(line: str) -> str:
    return line.rstrip("\r\n")


def _docs(lines: Iterable[str]) -> List[str]:
    result: List[str] = []
    for line in lines:
        line = line.strip()
        if line:
            result.append(line)
    return result


def _split_top(text: str, separator: str) -> List[str]:
    """Split on a separator outside <>, (), [] and {}."""
    result: List[str] = []
    start = 0
    angle = paren = bracket = brace = 0
    for i, ch in enumerate(text):
        if ch == "<":
            angle += 1
        elif ch == ">":
            angle = max(0, angle - 1)
        elif ch == "(":
            paren += 1
        elif ch == ")":
            paren = max(0, paren - 1)
        elif ch == "[":
            bracket += 1
        elif ch == "]":
            bracket = max(0, bracket - 1)
        elif ch == "{":
            brace += 1
        elif ch == "}":
            brace = max(0, brace - 1)
        elif ch == separator and angle == 0 and paren == 0 and bracket == 0 and brace == 0:
            result.append(text[start:i].strip())
            start = i + 1
    result.append(text[start:].strip())
    return [part for part in result if part]


def _matching(text: str, start: int, open_ch: str, close_ch: str) -> int:
    depth = 0
    for i in range(start, len(text)):
        if text[i] == open_ch:
            depth += 1
        elif text[i] == close_ch:
            depth -= 1
            if depth == 0:
                return i
    return -1


def _split_field(text: str) -> Tuple[str, str]:
    """Split 'name Type notes' into member name and the type plus notes."""
    match = re.match(r"^([^\s]+)\s+(.*)$", text.strip())
    if not match:
        return text.strip(), ""
    return match.group(1), match.group(2).strip()


def _split_notes(text: str) -> Tuple[str, str]:
    """Separate a LuaLS type from the generator's trailing notes.

    A callback or table type can contain spaces, so only the generator's known
    note prefixes are treated as the boundary.
    """
    for marker in (" Read-only.", " A copy:"):
        index = text.find(marker)
        if index >= 0:
            return text[:index].strip(), text[index + 1:].strip()
    return text.strip(), ""


def _lua_params_from_fun(params: str) -> List[TstlParam]:
    """Parse the parameter list inside fun(...)."""
    result: List[TstlParam] = []
    for index, raw in enumerate(_split_top(params, ",")):
        if not raw:
            continue
        if raw.strip() == "...":
            result.append(TstlParam("...", "any"))
            continue
        match = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)(\?)?\s*:\s*(.+)$", raw)
        if match:
            result.append(TstlParam(match.group(1), match.group(3).strip(), bool(match.group(2))))
        else:
            result.append(TstlParam(f"p{index + 1}", raw))
    return result


def _lua_params_from_signature(signature: str) -> List[str]:
    names: List[str] = []
    for raw in _split_top(signature, ","):
        raw = raw.strip()
        if not raw:
            continue
        names.append(raw)
    return names


def _parse_method_params(annotations: List[TstlParam], signature: str) -> List[TstlParam]:
    source_names = _lua_params_from_signature(signature)
    result: List[TstlParam] = []
    for index, name in enumerate(source_names):
        name = name.strip()
        if name == "...":
            result.append(TstlParam("...", "any"))
            continue
        if index < len(annotations):
            annotation = annotations[index]
            result.append(TstlParam(name, annotation.type, annotation.optional))
        else:
            result.append(TstlParam(name, "any"))
    # Annotated parameters that the simplified Lua signature could not name
    for annotation in annotations[len(result):]:
        result.append(TstlParam(annotation.name, annotation.type, annotation.optional))
    return result


def parse_lua_stubs(path: str) -> Tuple[OrderedDict[str, TstlClass], OrderedDict[str, TstlEnum], List[TstlFunction], OrderedDict[str, str]]:
    classes: "OrderedDict[str, TstlClass]" = OrderedDict()
    enums: "OrderedDict[str, TstlEnum]" = OrderedDict()
    functions: List[TstlFunction] = []
    aliases: "OrderedDict[str, str]" = OrderedDict()

    current_class: Optional[TstlClass] = None
    current_enum: Optional[TstlEnum] = None
    in_enum_body = False
    pending_params: List[TstlParam] = []
    pending_return = ""
    pending_docs: List[str] = []

    with open(path, encoding="utf-8") as handle:
        lines = handle.readlines()

    def reset_pending() -> None:
        nonlocal pending_params, pending_return, pending_docs
        pending_params = []
        pending_return = ""
        pending_docs = []

    for raw_line in lines:
        line = _strip_comment(raw_line)
        stripped = line.strip()
        if not stripped:
            continue
        if in_enum_body:
            member = ENUM_BODY_RE.match(line)
            if member and current_enum is not None:
                current_enum.members.append((member.group(1), int(member.group(2))))
                continue
            if stripped == "}":
                in_enum_body = False
                current_enum = None
            continue

        match = CLASS_RE.match(stripped)
        if match:
            current_class = TstlClass(match.group(1), match.group(2) or "", _docs(pending_docs))
            classes[current_class.name] = current_class
            current_enum = None
            reset_pending()
            continue

        match = ENUM_RE.match(stripped)
        if match:
            current_enum = TstlEnum(match.group(1), _docs(pending_docs))
            enums[current_enum.name] = current_enum
            current_class = None
            reset_pending()
            continue

        match = ALIAS_RE.match(stripped)
        if match:
            aliases[match.group(1)] = match.group(2).strip()
            reset_pending()
            continue

        match = FIELD_RE.match(stripped)
        if match and current_class is not None:
            member_name, remainder = _split_field(match.group(1))
            member_type, notes = _split_notes(remainder)
            current_class.fields.append(TstlField(member_name, member_type, notes.startswith("Read-only."), _docs(pending_docs)))
            pending_docs = []
            continue

        match = OVERLOAD_RE.match(stripped)
        if match and current_class is not None:
            current_class.constructors.append(_lua_params_from_fun(match.group(1)))
            continue

        match = PARAM_RE.match(stripped)
        if match:
            name = match.group(1)
            if name == "...":
                pending_params.append(TstlParam("...", match.group(3).strip()))
            else:
                pending_params.append(TstlParam(name, match.group(3).strip(), bool(match.group(2))))
            continue

        match = RETURN_RE.match(stripped)
        if match:
            pending_return = match.group(1).strip()
            continue

        match = OPERATOR_RE.match(stripped)
        if match and current_class is not None:
            current_class.operators.append(TstlOperator(
                match.group(1), (match.group(2) or "").strip(), match.group(3).strip()))
            continue
        if stripped.startswith("---@"):
            continue
        if stripped.startswith("---"):
            pending_docs.append(stripped[3:].strip())
            continue

        match = FUNCTION_RE.match(stripped)
        if match:
            owner = match.group(1)
            separator = match.group(2)
            member = match.group(3)
            signature = match.group(4)
            if separator is None:
                functions.append(TstlFunction(owner, _parse_method_params(pending_params, signature),
                                              pending_return or "void", _docs(pending_docs)))
            elif current_class is not None and owner == current_class.name:
                current_class.methods.append(TstlCallable(
                    member or owner,
                    _parse_method_params(pending_params, signature),
                    pending_return or "void",
                    static=(separator == "."),
                ))
            reset_pending()
            continue

        # Class tables are emitted as Name = {}. Enums are already in body mode.
        table_match = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\{", stripped)
        if table_match:
            name = table_match.group(1)
            if current_enum is not None and name == current_enum.name:
                in_enum_body = True
                pending_docs = []
                continue
            if name in classes:
                classes[name].has_value = True
                pending_docs = []
                continue

    return classes, enums, functions, aliases


# ---------------------------------------------------------------------------
# Static properties from the generated editor header
# ---------------------------------------------------------------------------


def parse_static_properties(header_path: str) -> set:
    with open(header_path, encoding="utf-8", errors="replace") as handle:
        text = handle.read()
    start = text.find("getEngineStaticProperties")
    if start < 0:
        raise RuntimeError("getEngineStaticProperties() was not found in " + header_path)
    end = text.find("};", start)
    if end < 0:
        end = len(text)
    result = set()
    for value in re.findall(r'"([^"]+)"', text[start:end]):
        if "." in value:
            result.add(value)
    # Constants are static values too, but the header keeps them in the API
    # symbol table rather than in getEngineStaticProperties().
    for name, parent in re.findall(
            r'\{"([^"]+)",\s*"Constant",\s*"[^"]*",\s*"([A-Za-z_][A-Za-z0-9_]*)"\}', text):
        result.add(f"{parent}.{name}")
    return result


# ---------------------------------------------------------------------------
# LuaLS -> TypeScript types
# ---------------------------------------------------------------------------

# Engine names are exported unchanged. The module import shadows the ECMAScript
# global inside a script, so Object does not need a GameObject alias.
TS_CLASS_ALIASES: dict[str, str] = {}

# LuaLS ---@operator name -> (TSTL operator method type, is_unary).
# The __tstlExtension brand makes a.add(b) transpile directly to a + b.
# eq / le have no operator map; == and < compile directly to Lua operators.
OPERATOR_METHOD_TYPES: dict[str, Tuple[str, bool]] = {
    "add": ("LuaAdditionMethod", False),
    "sub": ("LuaSubtractionMethod", False),
    "mul": ("LuaMultiplicationMethod", False),
    "div": ("LuaDivisionMethod", False),
    "mod": ("LuaModuloMethod", False),
    "pow": ("LuaPowerMethod", False),
    "idiv": ("LuaFloorDivisionMethod", False),
    "band": ("LuaBitwiseAndMethod", False),
    "bor": ("LuaBitwiseOrMethod", False),
    "bxor": ("LuaBitwiseExclusiveOrMethod", False),
    "shl": ("LuaBitwiseLeftShiftMethod", False),
    "shr": ("LuaBitwiseRightShiftMethod", False),
    "concat": ("LuaConcatMethod", False),
    "lt": ("LuaLessThanMethod", False),
    "gt": ("LuaGreaterThanMethod", False),
    "unm": ("LuaNegationMethod", True),
    "bnot": ("LuaBitwiseNotMethod", True),
    "len": ("LuaLengthMethod", True),
}


def _operator_member_lines(cls: TstlClass, used: "OrderedDict[str, bool]") -> List[str]:
    """Group ---@operator annotations into typed properties; combine overloads with intersections."""
    taken = {method.name for method in cls.methods} | {item.name for item in cls.fields}
    grouped: "OrderedDict[str, List[TstlOperator]]" = OrderedDict()
    for operator in cls.operators:
        if operator.name in taken or operator.name not in OPERATOR_METHOD_TYPES:
            continue
        grouped.setdefault(operator.name, []).append(operator)

    lines: List[str] = []
    for name, operators in grouped.items():
        type_name, unary = OPERATOR_METHOD_TYPES[name]
        used[type_name] = unary
        signatures: List[str] = []
        seen = set()
        for operator in operators:
            if unary:
                text = f"{type_name}<{lua_type_to_ts(operator.returns)}>"
            else:
                operand = lua_type_to_ts(operator.operand) if operator.operand else "any"
                text = f"{type_name}<{operand}, {lua_type_to_ts(operator.returns)}>"
            if text not in seen:
                seen.add(text)
                signatures.append(text)
        lines.append(f"    {name}: {' & '.join(signatures)};")
    return lines


def _operator_preamble(used: "OrderedDict[str, bool]") -> List[str]:
    if not used:
        return []
    lines = [
        "// Operator properties use TSTL operator maps: v.add(other) compiles to v + other (no Lua method is emitted).",
        "interface LuaExtension<TBrand extends string> {",
        "    readonly __tstlExtension: TBrand;",
        "}",
    ]
    for type_name, unary in used.items():
        brand = type_name[3:] if type_name.startswith("Lua") else type_name
        if unary:
            lines.append(
                f'type {type_name}<TReturn> = (() => TReturn) & LuaExtension<"{brand}">;'
            )
        else:
            lines.append(
                f'type {type_name}<TRight, TReturn> = '
                f'((right: TRight) => TReturn) & LuaExtension<"{brand}">;'
            )
    lines.append("")
    return lines


def ts_class_name(name: str) -> str:
    return TS_CLASS_ALIASES.get(name, name)


def lua_type_to_ts(lua_type: str) -> str:
    lua_type = lua_type.strip()
    if not lua_type:
        return "void"

    if lua_type.endswith("?") and not lua_type.endswith("??"):
        inner = lua_type_to_ts(lua_type[:-1])
        return f"{inner} | undefined"

    parts = _split_top(lua_type, "|")
    if len(parts) > 1:
        return " | ".join(lua_type_to_ts(part) for part in parts)

    if lua_type.startswith("fun("):
        close = _matching(lua_type, 3, "(", ")")
        if close >= 0:
            inner = lua_type[4:close]
            rest = lua_type[close + 1:].strip()
            if rest.startswith(":"):
                returns = lua_type_to_ts(rest[1:])
            else:
                returns = "void"
            params = []
            for param in _lua_params_from_fun(inner):
                if param.name == "...":
                    params.append("...args: any[]")
                elif param.optional:
                    params.append(f"{param.name}?: {lua_type_to_ts(param.type)}")
                else:
                    params.append(f"{param.name}: {lua_type_to_ts(param.type)}")
            return f"(({', '.join(params)}) => {returns})"
        return "any"

    if lua_type.startswith("table<") and lua_type.endswith(">"):
        args = _split_top(lua_type[6:-1], ",")
        if len(args) == 2:
            key = lua_type_to_ts(args[0])
            value = lua_type_to_ts(args[1])
            if key in ("string", "number"):
                return f"Record<{key}, {value}>"
        return "any"

    if lua_type.startswith("{") and lua_type.endswith("}"):
        inner = lua_type[1:-1].strip()
        if inner:
            return lua_type_to_ts(inner) + "[]"
        return "any[]"

    if lua_type.endswith("[]"):
        return lua_type_to_ts(lua_type[:-2]) + "[]"

    if lua_type in TS_CLASS_ALIASES:
        return TS_CLASS_ALIASES[lua_type]

    simple = {
        "integer": "number",
        "number": "number",
        "float": "number",
        "double": "number",
        "bool": "boolean",
        "boolean": "boolean",
        "string": "string",
        "nil": "undefined",
        "void": "void",
        "any": "any",
        "table": "any",
        "function": "any",
        "userdata": "any",
        "lightuserdata": "any",
        "thread": "any",
        "unknown": "unknown",
    }
    return simple.get(lua_type, lua_type)


# ---------------------------------------------------------------------------
# TypeScript declaration writing
# ---------------------------------------------------------------------------


def _ts_doc(lines: List[str], indent: str = "") -> List[str]:
    if not lines:
        return []
    result = [indent + "/**"]
    for line in lines:
        result.append(indent + " * " + line.replace("*/", "* /"))
    result.append(indent + " */")
    return result


def _property_name(name: str) -> str:
    if re.match(r"^[A-Za-z_$][A-Za-z0-9_$]*$", name) and name not in ("constructor",):
        return name
    return '["' + name.replace("\\", "\\\\").replace('"', '\\"') + '"]'


def _method_name(name: str) -> str:
    if re.match(r"^[A-Za-z_$][A-Za-z0-9_$]*$", name):
        return name
    return '["' + name.replace("\\", "\\\\").replace('"', '\\"') + '"]'


def _params_text(params: List[TstlParam]) -> str:
    result: List[str] = []
    for param in params:
        if param.name == "...":
            result.append("...args: any[]")
        else:
            suffix = "?" if param.optional else ""
            result.append(f"{param.name}{suffix}: {lua_type_to_ts(param.type)}")
    return ", ".join(result)


def _field_line(field: TstlField, force_readonly: bool = False) -> str:
    readonly = "readonly " if force_readonly or field.readonly else ""
    return f"{readonly}{_property_name(field.name)}: {lua_type_to_ts(field.type)};"


def _callable_line(callable: TstlCallable) -> str:
    return f"{_method_name(callable.name)}({_params_text(callable.params)}): {lua_type_to_ts(callable.returns)};"


def _static_callable_line(callable: TstlCallable) -> str:
    params = _params_text(callable.params)
    prefix = "this: void" + (", " if params else "")
    return f"static {_method_name(callable.name)}({prefix}{params}): {lua_type_to_ts(callable.returns)};"


def generate_tstl_module_dts(classes: OrderedDict[str, TstlClass], enums: OrderedDict[str, TstlEnum],
                             functions: List[TstlFunction], static_properties: set,
                             aliases: Optional[OrderedDict[str, str]] = None) -> str:
    """A module for `import { Object, Vector3 } from "doriax_tstl"`.

    The imported class names are module-scoped, so Object does not collide with
    the ECMAScript global. @customConstructor Object maps new Object(...)
    directly to the existing Lua Object(...) calls.
    """
    class_names = set(classes)
    used_operators: "OrderedDict[str, bool]" = OrderedDict()
    body: List[str] = []

    if aliases:
        for name, target in aliases.items():
            body.append(f"export type {name} = {lua_type_to_ts(target)};")
        body.append("")

    for enum in enums.values():
        body += _ts_doc(enum.docs)
        body.append(f"export enum {enum.name} {{")
        for member, value in enum.members:
            body.append(f"    {member} = {value},")
        body.append("}")
        body.append("")

    for cls in classes.values():
        class_name = ts_class_name(cls.name)
        static_fields = [f for f in cls.fields if f"{cls.name}.{f.name}" in static_properties]
        instance_fields = [f for f in cls.fields if f"{cls.name}.{f.name}" not in static_properties]
        # Skip Lua metamethods (e.g. __tostring) that live on the metatable and cannot be called as methods.
        static_methods = [m for m in cls.methods if m.static and not m.name.startswith("__")]
        instance_methods = [m for m in cls.methods if not m.static and not m.name.startswith("__")]
        inheritance = f" extends {ts_class_name(cls.base)}" if cls.base and cls.base in class_names else ""
        operator_lines = _operator_member_lines(cls, used_operators)

        if not cls.has_value:
            # LuaScript is only a structural type in doriax.lua. It has no
            # global table in Lua, so exporting it as a runtime class produces
            # a nil base in __TS__ClassExtends. Emit an interface instead.
            body += _ts_doc(cls.docs)
            body.append(f"export interface {class_name}{inheritance} {{")
            for field in instance_fields:
                body += _ts_doc(field.docs, "    ")
                body.append("    " + _field_line(field))
            for method in instance_methods:
                body.append("    " + _callable_line(method))
            body += operator_lines
            body.append("}")
            body.append("")
            continue

        body += _ts_doc(cls.docs)
        body.append(f"/** @customConstructor {cls.name} */")
        body.append(f"export class {class_name}{inheritance} {{")
        for params in cls.constructors:
            body.append(f"    constructor({_params_text(params)});")
        for field in instance_fields:
            body += _ts_doc(field.docs, "    ")
            body.append("    " + _field_line(field))
        for field in static_fields:
            body += _ts_doc(field.docs, "    ")
            body.append("    static " + _field_line(field, force_readonly=True))
        for method in instance_methods:
            body.append("    " + _callable_line(method))
        body += operator_lines
        for method in static_methods:
            body.append("    " + _static_callable_line(method))
        body.append("}")
        body.append("")

    for function in functions:
        body += _ts_doc(function.docs)
        params = _params_text(function.params)
        params = "this: void" + (", " + params if params else "")
        body.append(f"export function {function.name}({params}): "
                    f"{lua_type_to_ts(function.returns)};")
        body.append("")

    lines = [
        "// Auto-generated by generate_tstl_declarations.py - DO NOT EDIT",
        "// TypeScriptToLua module declarations for the Doriax Lua environment.",
        "",
        *_operator_preamble(used_operators),
        *body,
    ]
    return "\n".join(lines).rstrip() + "\n"


def generate_tstl_module_lua(classes: OrderedDict[str, TstlClass], enums: OrderedDict[str, TstlEnum],
                             functions: List[TstlFunction]) -> str:
    entries: List[Tuple[str, str]] = []
    for name, cls in classes.items():
        if cls.has_value:
            entries.append((ts_class_name(name), name))
    entries += [(name, name) for name in enums]
    entries += [(function.name, function.name) for function in functions]

    lines = [
        "-- Auto-generated by generate_tstl_declarations.py - DO NOT EDIT",
        "-- Module aliases for import-sensitive TSTL class names.",
        "-- Operators are compiled via TSTL operator maps into +, -, *, /, etc.; no runtime wrappers are needed here.",
        "return {",
    ]
    for ts_name, lua_name in entries:
        lines.append(f"    {ts_name} = {lua_name},")
    lines += ["}", ""]
    return "\n".join(lines)


def main() -> int:
    if len(sys.argv) != 5:
        print(f"Usage: {sys.argv[0]} <engine_api_suggestions.h> <doriax.lua> "
              f"<doriax_tstl.d.ts> <doriax_tstl.lua>", file=sys.stderr)
        return 1

    header_path, lua_path, output_path, module_lua_path = sys.argv[1:5]
    static_properties = parse_static_properties(header_path)
    classes, enums, functions, aliases = parse_lua_stubs(lua_path)
    text = generate_tstl_module_dts(classes, enums, functions, static_properties, aliases)

    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    with open(output_path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)
    print(f"[generate_tstl_declarations] Generated {output_path} "
          f"({len(classes)} classes, {len(enums)} enums, {len(functions)} functions)")

    os.makedirs(os.path.dirname(os.path.abspath(module_lua_path)), exist_ok=True)
    with open(module_lua_path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(generate_tstl_module_lua(classes, enums, functions))
    print(f"[generate_tstl_declarations] Generated {module_lua_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

