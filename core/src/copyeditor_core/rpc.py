# Copyright (c) 2026 David Such
#
# This software is released under the MIT License.
# https://opensource.org/licenses/MIT

"""JSON-RPC 2.0 over stdio, one JSON object per line.

The editor shell spawns ``copyeditor-core serve`` once and keeps it alive.
Requests and responses are newline-delimited so that no framing headers are
needed. Methods:

| Method        | Params                                   | Result                       |
|---------------|------------------------------------------|------------------------------|
| ``ping``      | none                                     | ``"pong"``                   |
| ``version``   | none                                     | package version string       |
| ``count``     | ``source``                               | ``{visible, prose}``         |
| ``analyse``   | ``source``, optional ``path``, ``band``  | analysis report              |
| ``analyseFile`` | ``path``, optional ``band``            | analysis report              |
| ``shutdown``  | none                                     | ``null``, then the loop exits |

When ``path`` is given, ``.copyeditor.json`` is looked up from that path.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any, Callable, TextIO

from . import __version__
from .analysis import Config, analyse_source
from .counts import prose_word_count, visible_word_count

PARSE_ERROR = -32700
INVALID_REQUEST = -32600
METHOD_NOT_FOUND = -32601
INVALID_PARAMS = -32602
INTERNAL_ERROR = -32603


class RpcError(Exception):
    def __init__(self, code: int, message: str) -> None:
        super().__init__(message)
        self.code = code


def _config_for(params: dict[str, Any]) -> Config:
    path = params.get("path")
    return Config.find(Path(path)) if path else Config()


def _require(params: dict[str, Any], name: str) -> Any:
    if name not in params:
        raise RpcError(INVALID_PARAMS, f"missing parameter: {name}")
    return params[name]


def _count(params: dict[str, Any]) -> dict[str, int]:
    source = _require(params, "source")
    return {"visible": visible_word_count(source), "prose": prose_word_count(source)}


def _analyse(params: dict[str, Any]) -> dict[str, Any]:
    return analyse_source(_require(params, "source"), _config_for(params), params.get("band"))


def _analyse_file(params: dict[str, Any]) -> dict[str, Any]:
    path = Path(_require(params, "path"))
    try:
        source = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise RpcError(INVALID_PARAMS, f"cannot read {path}: {exc}") from exc
    return analyse_source(source, Config.find(path), params.get("band"))


METHODS: dict[str, Callable[[dict[str, Any]], Any]] = {
    "ping": lambda _: "pong",
    "version": lambda _: __version__,
    "count": _count,
    "analyse": _analyse,
    "analyseFile": _analyse_file,
    "shutdown": lambda _: None,
}


def handle(line: str) -> tuple[dict[str, Any] | None, bool]:
    """Handle one request line. Returns (response or None for notifications, stop)."""
    try:
        request = json.loads(line)
    except json.JSONDecodeError as exc:
        return {"jsonrpc": "2.0", "id": None, "error": {"code": PARSE_ERROR, "message": str(exc)}}, False

    request_id = request.get("id") if isinstance(request, dict) else None
    try:
        if not isinstance(request, dict) or request.get("jsonrpc") != "2.0" or "method" not in request:
            raise RpcError(INVALID_REQUEST, "not a JSON-RPC 2.0 request")
        method = METHODS.get(request["method"])
        if method is None:
            raise RpcError(METHOD_NOT_FOUND, f"unknown method: {request['method']}")
        params = request.get("params") or {}
        if not isinstance(params, dict):
            raise RpcError(INVALID_PARAMS, "params must be an object")
        result = method(params)
        response = {"jsonrpc": "2.0", "id": request_id, "result": result}
    except RpcError as exc:
        response = {"jsonrpc": "2.0", "id": request_id, "error": {"code": exc.code, "message": str(exc)}}
    except Exception as exc:  # report, never crash the service
        response = {"jsonrpc": "2.0", "id": request_id, "error": {"code": INTERNAL_ERROR, "message": repr(exc)}}

    stop = isinstance(request, dict) and request.get("method") == "shutdown"
    if isinstance(request, dict) and "id" not in request:
        return None, stop
    return response, stop


def serve(stdin: TextIO = sys.stdin, stdout: TextIO = sys.stdout) -> int:
    for line in stdin:
        if not line.strip():
            continue
        response, stop = handle(line)
        if response is not None:
            stdout.write(json.dumps(response, ensure_ascii=False) + "\n")
            stdout.flush()
        if stop:
            break
    return 0
