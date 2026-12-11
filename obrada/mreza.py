# UrbanCool Podgorica - fiksna prostorna mreza
# Svi izvori (svaki satelitski snimak, OSM podaci) svode se na ISTU mrezu,
# pa se zone mogu porediti iz datuma u datum.

import numpy as np
import rasterio
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling, transform as transformisi

CRS = "EPSG:32634"          # UTM zona 34N, koordinatni sistem Landsat snimaka za Podgoricu
PIKSEL = 30                 # rezolucija Landsat snimaka u metrima
N = 7                       # zona = 7 x 7 piksela = 210 x 210 m
ZAPAD, SJEVER = 347640, 4708080   # gornji lijevi ugao mreze (UTM)
ZONA_REDOVA, ZONA_KOLONA = 81, 84  # 81 x 84 zone = oko 17 x 17.6 km

VISINA, SIRINA = ZONA_REDOVA * N, ZONA_KOLONA * N
TRANSFORM = from_origin(ZAPAD, SJEVER, PIKSEL, PIKSEL)

# granice podrucja u stepenima (za pretragu snimaka i OSM-a)
GRANICE_WGS84 = (19.15, 42.36, 19.36, 42.51)  # zapad, jug, istok, sjever


def ucitaj_na_mrezu(izvor, resampling=Resampling.nearest):
    """Ucita kanal (lokalni fajl ili URL) i prebaci ga na fiksnu mrezu.
    Cita se samo dio snimka koji pokriva Podgoricu."""
    cilj = np.zeros((VISINA, SIRINA), dtype="float32")
    with rasterio.open(izvor) as src:
        reproject(
            source=rasterio.band(src, 1), destination=cilj,
            src_transform=src.transform, src_crs=src.crs, src_nodata=0,
            dst_transform=TRANSFORM, dst_crs=CRS, dst_nodata=0,
            resampling=resampling,
        )
    return cilj


def po_zonama(mreza, funkcija=np.nanmean):
    """Agregira piksele u zone 7 x 7 (npr. prosjek)."""
    blokovi = mreza.reshape(ZONA_REDOVA, N, ZONA_KOLONA, N).swapaxes(1, 2).reshape(ZONA_REDOVA, ZONA_KOLONA, N * N)
    with np.errstate(all="ignore"):
        import warnings
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            return funkcija(blokovi, axis=2)


def poligoni_zona():
    """Poligon (u stepenima) za svaku zonu, za prikaz na mapi."""
    poligoni = []
    for r in range(ZONA_REDOVA):
        for k in range(ZONA_KOLONA):
            x0, y0 = ZAPAD + k * N * PIKSEL, SJEVER - r * N * PIKSEL
            x1, y1 = x0 + N * PIKSEL, y0 - N * PIKSEL
            lon, lat = transformisi(CRS, "EPSG:4326", [x0, x1, x1, x0, x0], [y0, y0, y1, y1, y0])
            poligoni.append([[round(a, 6), round(b, 6)] for a, b in zip(lon, lat)])
    return poligoni


def u_mrezu(lon, lat):
    """Geografske koordinate -> (red, kolona) piksela u mrezi."""
    x, y = transformisi("EPSG:4326", CRS, lon, lat)
    kol = ((np.array(x) - ZAPAD) // PIKSEL).astype(int)
    red = ((SJEVER - np.array(y)) // PIKSEL).astype(int)
    return red, kol
