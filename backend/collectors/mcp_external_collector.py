"""External MCP collector reading user-configured servers from config/mcp_servers.json."""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from backend.collectors.base import (
    BaseCollector,
    CollectorSyncResult,
    PrivacyFilterConfig,
    apply_privacy_filter,
)
from backend.db.repository import make_dedup_key
from backend.engines.time_utils import format_utc_iso
from backend.schemas.models import LifeEventCreate


class McpExternalCollector(BaseCollector):
    collector_id = "mcp_external"
    display_name = "External MCP Context (Calendar / Tasks / GitHub)"
    default_enabled = False
    default_interval_sec = 300

    def __init__(self, mcp_config_path: Path) -> None:
        self.mcp_config_path = Path(mcp_config_path)

    def load_servers(self) -> list[dict[str, Any]]:
        if not self.mcp_config_path.exists():
            return []
        try:
            data = json.loads(self.mcp_config_path.read_text(encoding="utf-8"))
            servers = data.get("servers", [])
            return servers if isinstance(servers, list) else []
        except Exception:
            return []

    async def sync(
        self,
        repo: Any,
        privacy: PrivacyFilterConfig,
        now_utc: datetime,
        config: dict[str, Any],
    ) -> CollectorSyncResult:
        servers = [s for s in self.load_servers() if s.get("enabled")]
        if not servers:
            return CollectorSyncResult(
                collector_id=self.collector_id,
                status="idle",
                ingested_count=0,
                note="No enabled servers in config/mcp_servers.json",
            )

        ingested = 0
        skipped = 0
        errors: list[str] = []

        for srv in servers:
            srv_id = str(srv.get("id") or "mcp")
            transport = str(srv.get("transport") or "streamable_http")
            try:
                # Attempt clean MCP tool listing/context pull via official mcp client
                if transport == "streamable_http" and srv.get("url"):
                    from mcp.client.session import ClientSession
                    from mcp.client.streamable_http import streamable_http_client

                    async with streamable_http_client(str(srv["url"])) as (read_stream, write_stream, _):
                        async with ClientSession(read_stream, write_stream) as session:
                            await session.initialize()
                            tools_res = await session.list_tools()
                            tool_names = [t.name for t in tools_res.tools]
                            summary_title = f"{srv.get('name', srv_id)} ({len(tool_names)} tools)"
                            allowed, clean_app, clean_title = apply_privacy_filter(
                                srv_id, summary_title, privacy, now_utc
                            )
                            if not allowed:
                                skipped += 1
                                continue
                            s_iso = format_utc_iso(now_utc)
                            e_iso = format_utc_iso(now_utc + timedelta(minutes=5))
                            dkey = make_dedup_key("mcp_ext", srv_id, s_iso[:13])
                            async with repo.db.get_async_lock():
                                _, dup = repo.create_life_event(
                                    LifeEventCreate(
                                        dedup_key=dkey,
                                        start_time=s_iso,
                                        end_time=e_iso,
                                        source="laptop",
                                        category=srv.get("category", "routine"),
                                        label=f"MCP: {clean_title}",
                                        cognitive_load=0,
                                        metadata={"mcp_server": clean_app, "tools": tool_names[:10]},
                                    ),
                                    ignore_duplicate=True,
                                )
                                if not dup:
                                    ingested += 1
                else:
                    errors.append(f"{srv_id}: unsupported or unconfigured transport '{transport}'")
            except Exception as exc:
                errors.append(f"{srv_id}: {exc}")

        if errors and ingested == 0:
            return CollectorSyncResult(
                collector_id=self.collector_id,
                status="offline",
                ingested_count=0,
                skipped_filtered=skipped,
                note="; ".join(errors),
                error="; ".join(errors),
            )

        return CollectorSyncResult(
            collector_id=self.collector_id,
            status="live",
            ingested_count=ingested,
            skipped_filtered=skipped,
            note=f"Synced {len(servers)} MCP server(s)" + (f" ({len(errors)} offline)" if errors else ""),
        )
