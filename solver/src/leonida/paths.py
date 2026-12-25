"""Fixed locations inside the repository."""
from pathlib import Path

SOLVER = Path(__file__).resolve().parents[2]
ROOT = SOLVER.parent
CONFIG = ROOT / "config" / "scope.json"
RAW = SOLVER / "data" / "raw"
OVERRIDES = SOLVER / "data" / "overrides"
BUILD = SOLVER / "build"
WEB_DATA = ROOT / "web" / "public" / "data"

SOURCE_REPO = "https://github.com/fbritoferreira/gta6"
RAW_FILES = ["roads", "locations", "land", "surface", "rails", "categories"]
ATTRIBUTION = ("Map data: Open GTA 6 Map by fbritoferreira and contributors, CC BY 4.0 "
               "(https://github.com/fbritoferreira/gta6). Data was changed: filtered, "
               "deduplicated and joined into a road graph.")
