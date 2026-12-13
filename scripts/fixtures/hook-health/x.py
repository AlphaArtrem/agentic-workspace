from pathlib import Path


def parse_path(raw: str) -> Path | None:
    return Path(raw) if raw else None
