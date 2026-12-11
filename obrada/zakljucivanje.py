# UrbanCool Podgorica - mehanizam zakljucivanja (ulancavanje unaprijed)
# Polazi od poznatih cinjenica, primjenjuje pravila cijih su svi uslovi ispunjeni
# i dodaje nove cinjenice sve dok se nista novo ne moze izvesti.
# Pravila se ucitavaju iz baza_znanja.json - odvojena su od koda.

import json
import os

PUTANJA = os.path.join(os.path.dirname(__file__), "baza_znanja.json")
BAZA = json.load(open(PUTANJA, encoding="utf-8"))

OPERATORI = {
    ">=": lambda a, b: a >= b,
    "<": lambda a, b: a < b,
    "==": lambda a, b: a == b,
    "!=": lambda a, b: a != b,
}


def uslov_ispunjen(cinjenice, uslov):
    cinjenica, operator, vrijednost = uslov
    if operator == "!=":  # "nije X" vazi i kad je cinjenica poznata s drugom vrijednoscu
        return cinjenica in cinjenice and cinjenice[cinjenica] != vrijednost
    return cinjenica in cinjenice and cinjenice[cinjenica] is not None and OPERATORI[operator](cinjenice[cinjenica], vrijednost)


def zakljuci(cinjenice, grupa="klasifikacija"):
    cinjenice = dict(cinjenice)
    primijenjena = []
    ima_novih = True
    while ima_novih:
        ima_novih = False
        for pravilo in BAZA[grupa]:
            kljuc, vrijednost = pravilo["onda"]
            if kljuc in cinjenice:
                continue
            if all(uslov_ispunjen(cinjenice, u) for u in pravilo["ako"]):
                cinjenice[kljuc] = vrijednost
                primijenjena.append(pravilo["id"])
                ima_novih = True
    return cinjenice, primijenjena
