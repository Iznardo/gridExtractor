"""`--profile-memory`: how much memory each series costs.

Logs, after every series, the process RSS (what the system sees) and the
Python allocation peak during that series (tracemalloc). tracemalloc slows
the run down, so it only runs with the flag.
"""

from __future__ import annotations

import logging
import tracemalloc
from pathlib import Path

log = logging.getLogger("extraction")


def rss_mb() -> float | None:
    """Resident memory of this process in MB (Linux /proc; None elsewhere)."""
    try:
        for line in Path("/proc/self/status").read_text().splitlines():
            if line.startswith("VmRSS:"):
                return int(line.split()[1]) / 1024
    except OSError:
        pass
    return None


class MemoryProfiler:
    def __init__(self, enabled: bool) -> None:
        self.enabled = enabled
        self.peak_mb = 0.0
        if enabled:
            tracemalloc.start()
            log.info("Memory profiling on. RSS at start: %s MB.", _fmt(rss_mb()))

    def series_done(self, series_id) -> None:
        if not self.enabled:
            return
        current, peak = tracemalloc.get_traced_memory()
        tracemalloc.reset_peak()
        self.peak_mb = max(self.peak_mb, peak / 2**20)
        log.info("Memory after series %s: RSS %s MB | Python now %.1f MB, peak "
                 "during the series %.1f MB.", series_id, _fmt(rss_mb()),
                 current / 2**20, peak / 2**20)

    def finish(self) -> None:
        if not self.enabled:
            return
        log.info("Memory: highest Python peak of a series %.1f MB, RSS at the "
                 "end %s MB.", self.peak_mb, _fmt(rss_mb()))
        tracemalloc.stop()


def _fmt(v: float | None) -> str:
    return "?" if v is None else f"{v:.0f}"
