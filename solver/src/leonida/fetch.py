"""Download the CC BY 4.0 map data and pin the source commit."""
import json
import urllib.request

from . import paths

API = "https://api.github.com/repos/fbritoferreira/gta6/commits/main"
RAW_URL = "https://raw.githubusercontent.com/fbritoferreira/gta6/{ref}/public/data/{name}.json"
MAX_BYTES = 64 * 1024 * 1024


def _get(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "leonida-router-solver"})
    with urllib.request.urlopen(req, timeout=60) as r:
        data = r.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise RuntimeError(f"{url}: larger than {MAX_BYTES} bytes")
    return data


def fetch(ref: str | None = None) -> dict:
    """Download every data file at one commit. ref=None means current main."""
    if ref is None:
        ref = json.loads(_get(API))["sha"]
    paths.RAW.mkdir(parents=True, exist_ok=True)
    sizes = {}
    for name in paths.RAW_FILES:
        data = _get(RAW_URL.format(ref=ref, name=name))
        json.loads(data)  # must parse
        (paths.RAW / f"{name}.json").write_bytes(data)
        sizes[name] = len(data)
    meta = {"source": paths.SOURCE_REPO, "commit": ref, "files": sizes,
            "licence": "CC BY 4.0"}
    (paths.RAW / "SOURCE.json").write_text(json.dumps(meta, indent=2))
    return meta
