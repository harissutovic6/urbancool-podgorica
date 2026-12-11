# UrbanCool Podgorica - nazivi za mapu (kao na Google mapama): ulice, vazni objekti i parkovi
# Cita podaci/zgrade.json, podaci/zelenilo.json i (ako postoji) podaci/ulice.json iz OpenStreetMap-a.
# Pokretanje (iz foldera obrada):  python nazivi.py
# Rezultat: ../web/podaci/nazivi.json

import json
import os

PODACI = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "podaci")
WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", "podaci")

CIRILICA = dict(zip("абвгдђежзијклљмнњопрстћуфхцчџшАБВГДЂЕЖЗИЈКЛЉМНЊОПРСТЋУФХЦЧЏШ",
                    ["a", "b", "v", "g", "d", "đ", "e", "ž", "z", "i", "j", "k", "l", "lj", "m", "n", "nj", "o", "p", "r", "s", "t", "ć", "u", "f", "h", "c", "č", "dž", "š",
                     "A", "B", "V", "G", "D", "Đ", "E", "Ž", "Z", "I", "J", "K", "L", "Lj", "M", "N", "Nj", "O", "P", "R", "S", "T", "Ć", "U", "F", "H", "C", "Č", "Dž", "Š"]))
CIRILICA.update({"с": "s", "з": "z", "ś": "ś", "ź": "ź"})


def latinica(tekst):
    return "".join(CIRILICA.get(z, z) for z in tekst)


def naziv(tagovi):
    for k in ("name:cnr-Latn", "name:sr-Latn", "name:cnr", "name"):
        if tagovi.get(k):
            return latinica(tagovi[k]).strip()
    return None


# kategorija objekta -> (kod za boju ikone, vaznost: 1 = vidi se ranije, 2 = tek na vecem zumu)
def kategorija(t):
    a = t.get("amenity", "")
    b = t.get("building", "")
    if a in ("hospital", "clinic", "doctors", "pharmacy") or b == "hospital":
        return "zdravlje", 1 if (a == "hospital" or b == "hospital") else 2
    if a in ("university", "college", "school", "kindergarten") or b in ("university", "school", "college", "kindergarten", "dormitory"):
        return "obrazovanje", 1 if (a == "university" or b == "university") else 2
    if a in ("townhall", "courthouse", "police", "post_office", "embassy") or t.get("office") in ("government", "diplomatic") or b in ("government", "civic", "public"):
        return "uprava", 1 if t.get("office") == "government" or a in ("townhall", "courthouse") else 2
    if a == "place_of_worship" or b in ("church", "mosque", "cathedral", "chapel"):
        return "vjera", 1 if b == "cathedral" else 2
    if a in ("theatre", "cinema", "arts_centre", "library") or t.get("tourism") in ("museum", "gallery", "attraction") or t.get("leisure") in ("sports_centre", "stadium") or b in ("stadium", "sports_hall"):
        return "kultura", 1
    if t.get("shop") or a in ("marketplace",) or b in ("retail", "commercial", "supermarket"):
        return "kupovina", 1 if t.get("shop") == "mall" else 2
    if t.get("tourism") in ("hotel", "hostel", "motel") or b == "hotel":
        return "hotel", 2
    if a in ("restaurant", "cafe", "fast_food", "bar", "pub"):
        return "hrana", 2
    if b in ("train_station",) or a in ("bus_station",) or t.get("public_transport") == "station":
        return "prevoz", 1
    return "ostalo", 2


def mjesta():
    izlaz, vidjeno = [], set()
    for el in json.load(open(os.path.join(PODACI, "zgrade.json"), encoding="utf-8"))["elements"]:
        t = el.get("tags", {})
        n = naziv(t)
        c = el.get("center")
        if not n or not c or n.lower() in ("yes", "zgrada"):
            continue
        kat, vaznost = kategorija(t)
        kljuc = (n, round(c["lat"], 3), round(c["lon"], 3))
        if kljuc in vidjeno:
            continue
        vidjeno.add(kljuc)
        izlaz.append([n, round(c["lat"], 5), round(c["lon"], 5), kat, vaznost])

    for el in json.load(open(os.path.join(PODACI, "zelenilo.json"), encoding="utf-8"))["elements"]:
        t = el.get("tags", {})
        n = naziv(t)
        geo = el.get("geometry")
        if not n or not geo or t.get("leisure") == "pitch":
            continue
        lat = sum(g["lat"] for g in geo) / len(geo)
        lon = sum(g["lon"] for g in geo) / len(geo)
        if (n, round(lat, 3), round(lon, 3)) in vidjeno:
            continue
        vidjeno.add((n, round(lat, 3), round(lon, 3)))
        izlaz.append([n, round(lat, 5), round(lon, 5), "park", 1])
    return izlaz


# vrsta puta -> klasa za crtanje (0 glavni bulevar ... 5 sporedni/servisni)
KLASA_PUTA = {"trunk": 0, "trunk_link": 0, "primary": 0, "primary_link": 0, "secondary": 1, "secondary_link": 1,
              "tertiary": 2, "tertiary_link": 2, "unclassified": 3, "residential": 3, "living_street": 3,
              "pedestrian": 4, "footway": 4, "path": 4, "steps": 4, "cycleway": 4, "service": 5, "track": 5}


def ulice():
    putanja = os.path.join(PODACI, "ulice.json")
    if not os.path.exists(putanja):
        print("Nema podaci/ulice.json - ulice se preskacu (pokreni preuzmi_ulice.bat).")
        return [], []
    imena, indeks, izlaz = [], {}, []
    for u in json.load(open(putanja, encoding="utf-8"))["ulice"]:
        klasa = KLASA_PUTA.get(u.get("vrsta"))
        if klasa is None:
            continue
        n = latinica(u["naziv"]).strip() if u.get("naziv") else None
        if n is None and klasa == 5:
            continue  # neimenovani servisni putevi samo opterecuju mapu
        if n is not None and n not in indeks:
            indeks[n] = len(imena)
            imena.append(n)
        # koordinate kao cijeli brojevi (1e5) i razlike od prethodne tacke - fajl je mnogo manji
        tacke, plat, plon = [], 0, 0
        for lat, lon in u["tacke"]:
            a, b = round(lat * 1e5), round(lon * 1e5)
            tacke += [a - plat, b - plon]
            plat, plon = a, b
        izlaz.append([klasa, -1 if n is None else indeks[n], tacke])
    return imena, izlaz


def main():
    m = mjesta()
    imena, u = ulice()
    os.makedirs(WEB, exist_ok=True)
    putanja = os.path.join(WEB, "nazivi.json")
    with open(putanja, "w", encoding="utf-8") as f:
        json.dump({"izvor": "OpenStreetMap", "mjesta": m, "imena_ulica": imena, "ulice": u}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Nazivi: {len(m)} objekata i parkova, {len(u)} dionica ulica ({len(imena)} naziva) -> web/podaci/nazivi.json "
          f"({os.path.getsize(putanja) / 1024 / 1024:.1f} MB)")


if __name__ == "__main__":
    main()
