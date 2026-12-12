# UrbanCool Podgorica - status automatskog sistema (prikazuje se na sajtu kao dokaz da sistem radi)
# Poziva ga GitHub Actions na kraju svakog pokretanja:  python status.py  [--osm]
# Rezultat: ../web/podaci/status.json

import json
import os
import sys
from datetime import datetime, timezone

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", "podaci")


def ucitaj(ime, podrazumijevano):
    try:
        return json.load(open(os.path.join(WEB, ime), encoding="utf-8"))
    except (OSError, ValueError):
        return podrazumijevano


def main():
    prije = ucitaj("status.json", {})
    serija = ucitaj("serija.json", {"datumi": []})
    klima = ucitaj("klima.json", {"dani": [], "dodano_dana": 0})
    n = len(serija["datumi"])
    status = {
        "provjera": datetime.now(timezone.utc).isoformat(timespec="minutes"),
        "nacin": os.environ.get("GITHUB_EVENT_NAME", "rucno"),
        "broj_snimaka": n,
        "novih_snimaka": max(0, n - prije.get("broj_snimaka", n)),
        "zadnji_snimak": serija["datumi"][-1] if n else None,
        "osm": datetime.now(timezone.utc).date().isoformat() if "--osm" in sys.argv else prije.get("osm"),
        "klima_do": klima["dani"][-1][0] if klima.get("dani") else None,
        "klima_dodano": klima.get("dodano_dana", 0),
        "broj_provjera": prije.get("broj_provjera", 0) + 1,
    }
    json.dump(status, open(os.path.join(WEB, "status.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("Status:", status)


if __name__ == "__main__":
    main()
