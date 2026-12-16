"""WebSocket telemetry hub (extracted from main.py in V2, behaviour preserved).

The hub itself is transport-only. Authentication/authorization for the
WebSocket endpoint lives in main.py's handler (session cookie or single-use
ticket + origin check), and every broadcast payload now carries an explicit
``source`` field distinguishing simulated telemetry from a genuine live feed
(V2 requirement F: never dress simulated data as live).
"""
from __future__ import annotations

import json
from typing import Any, Dict, Set

from fastapi import WebSocket


class TelemetryHub:
    def __init__(self) -> None:
        self.clients: Set[WebSocket] = set()

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.clients.add(ws)

    def disconnect(self, ws: WebSocket) -> None:
        self.clients.discard(ws)

    async def broadcast(self, message: Dict[str, Any]) -> None:
        dead = []
        raw = json.dumps(message)
        for ws in list(self.clients):
            try:
                await ws.send_text(raw)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)


hub = TelemetryHub()
