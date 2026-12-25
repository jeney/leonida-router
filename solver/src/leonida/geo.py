"""Land/water raster and small geometry helpers. All coordinates in map units."""
import numpy as np
from PIL import Image, ImageDraw

WORLD = 1024  # map is 1024 x 1024 units


class WaterMask:
    """Rasterised land.json. True = land."""

    def __init__(self, polygons, px_per_unit: int = 8):
        self.k = px_per_unit
        n = WORLD * px_per_unit
        im = Image.new("1", (n, n), 0)
        dr = ImageDraw.Draw(im)
        k = px_per_unit
        for poly in polygons:
            dr.polygon([(x * k, y * k) for x, y in poly[0]], fill=1)
        for poly in polygons:
            for hole in poly[1:]:
                dr.polygon([(x * k, y * k) for x, y in hole], fill=0)
        self.land = np.array(im, dtype=bool)
        self.n = n

    def _idx(self, x, y):
        xi = np.clip((np.asarray(x) * self.k).astype(int), 0, self.n - 1)
        yi = np.clip((np.asarray(y) * self.k).astype(int), 0, self.n - 1)
        return yi, xi

    def is_land(self, x, y):
        return self.land[self._idx(x, y)]

    def wet_units(self, a, b) -> float:
        """Length (map units) of the straight segment a-b that lies over water."""
        a = np.asarray(a, float); b = np.asarray(b, float)
        d = float(np.hypot(*(b - a)))
        m = max(2, int(d * self.k * 2) + 1)
        t = np.linspace(0.0, 1.0, m)
        xs = a[0] + (b[0] - a[0]) * t
        ys = a[1] + (b[1] - a[1]) * t
        return float((~self.is_land(xs, ys)).mean() * d)

    def wet_units_many(self, a, bs) -> np.ndarray:
        """wet_units from one point a to many points bs (N,2), vectorised."""
        a = np.asarray(a, float); bs = np.asarray(bs, float)
        d = np.hypot(bs[:, 0] - a[0], bs[:, 1] - a[1])
        m = max(2, int(d.max() * self.k * 2) + 1) if len(bs) else 2
        t = np.linspace(0.0, 1.0, m)[None, :]
        xs = a[0] + (bs[:, 0:1] - a[0]) * t
        ys = a[1] + (bs[:, 1:2] - a[1]) * t
        return (~self.is_land(xs, ys)).mean(axis=1) * d
