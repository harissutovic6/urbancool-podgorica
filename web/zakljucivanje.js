// UrbanCool Podgorica - mehanizam zakljucivanja u pretrazivacu
// Ista logika kao obrada/zakljucivanje.py: ulancavanje unaprijed nad pravilima
// iz podaci/baza_znanja.json. Ako vise pravila zakljucuje istu cinjenicu,
// vazi prvo pravilo po redoslijedu u bazi znanja.

const OPERATORI = {
  ">=": (a, b) => a >= b,
  "<": (a, b) => a < b,
  "==": (a, b) => a === b,
  "!=": (a, b) => a !== b,
};

function uslovIspunjen(cinjenice, [cinjenica, operator, vrijednost]) {
  if (!(cinjenica in cinjenice) || cinjenice[cinjenica] === null) return false;
  return OPERATORI[operator](cinjenice[cinjenica], vrijednost);
}

function zakljuci(baza, grupa, pocetneCinjenice) {
  const cinjenice = { ...pocetneCinjenice };
  const primijenjena = [];
  let imaNovih = true;
  while (imaNovih) {
    imaNovih = false;
    for (const pravilo of baza[grupa]) {
      const [kljuc, vrijednost] = pravilo.onda;
      if (kljuc in cinjenice) continue;
      if (pravilo.ako.every((u) => uslovIspunjen(cinjenice, u))) {
        cinjenice[kljuc] = vrijednost;
        primijenjena.push(pravilo);
        imaNovih = true;
      }
    }
  }
  return { cinjenice, primijenjena };
}
