// UrbanCool Podgorica - pjesacka ruta sa najmanjim toplotnim opterecenjem
// Graf: cvorovi su prohodne zone (imaju zgrade ili zelene povrsine), grane spajaju
// susjedne zone (8 smjerova). Dijkstra trazi:
//   - najkracu rutu:   cijena dionice = duzina
//   - najhladniju:     cijena dionice = duzina x tezina opterecenja zone (baza_znanja.json -> ruta.tezine)

const SMJEROVI = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]];

function napraviMrezuZona(zone) {
  const poKljucu = new Map();          // "r,k" -> id zone
  const centri = {};                   // id -> [lat, lng]
  for (const f of zone.features) {
    poKljucu.set(f.properties.r + "," + f.properties.k, f.id);
    const c = f.geometry.coordinates[0];
    let x = 0, y = 0;
    for (let i = 0; i < 4; i++) { x += c[i][0]; y += c[i][1]; }
    centri[f.id] = [y / 4, x / 4];
  }
  return { poKljucu, centri, svojstva: Object.fromEntries(zone.features.map((f) => [f.id, f.properties])) };
}

function prohodna(mreza, id, klase) {
  const p = mreza.svojstva[id];
  return klase[id] !== null && (p.zgrade > 0 || p.zelenilo > 0);
}

function udaljenostM(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

// najbliza prohodna zona tacki [lat, lng]
function najblizaZona(mreza, tacka, klase) {
  let najbolja = null, min = Infinity;
  for (const id in mreza.centri) {
    if (!prohodna(mreza, id, klase)) continue;
    const d = udaljenostM(tacka, mreza.centri[id]);
    if (d < min) { min = d; najbolja = Number(id); }
  }
  return { id: najbolja, udaljenost: min };
}

// binarni hip za Dijkstru
class Hip {
  constructor() { this.n = []; }
  get prazan() { return this.n.length === 0; }
  dodaj(cijena, id) {
    const n = this.n; n.push([cijena, id]);
    let i = n.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (n[p][0] <= n[i][0]) break; [n[p], n[i]] = [n[i], n[p]]; i = p; }
  }
  uzmi() {
    const n = this.n, vrh = n[0], kraj = n.pop();
    if (n.length) {
      n[0] = kraj; let i = 0;
      for (;;) {
        const l = 2 * i + 1, d = l + 1; let m = i;
        if (l < n.length && n[l][0] < n[m][0]) m = l;
        if (d < n.length && n[d][0] < n[m][0]) m = d;
        if (m === i) break;
        [n[m], n[i]] = [n[i], n[m]]; i = m;
      }
    }
    return vrh;
  }
}

// tezinaZone(id) vraca faktor kojim se mnozi duzina dionice (1 = samo duzina)
function dijkstra(mreza, od, doZone, klase, tezinaZone) {
  const cijena = { [od]: 0 }, prethodna = {};
  const hip = new Hip(); hip.dodaj(0, od);
  while (!hip.prazan) {
    const [c, id] = hip.uzmi();
    if (id === doZone) break;
    if (c > cijena[id]) continue;
    const p = mreza.svojstva[id];
    for (const [dr, dk] of SMJEROVI) {
      const sus = mreza.poKljucu.get((p.r + dr) + "," + (p.k + dk));
      if (sus === undefined || !prohodna(mreza, sus, klase)) continue;
      // dijagonala samo ako je bar jedan od dva bocna susjeda prohodan (ne "presijeca" prepreku)
      if (dr && dk) {
        const a = mreza.poKljucu.get((p.r + dr) + "," + p.k), b = mreza.poKljucu.get(p.r + "," + (p.k + dk));
        if (!((a !== undefined && prohodna(mreza, a, klase)) || (b !== undefined && prohodna(mreza, b, klase)))) continue;
      }
      const duzina = udaljenostM(mreza.centri[id], mreza.centri[sus]);
      const nova = c + duzina * (tezinaZone(id) + tezinaZone(sus)) / 2;
      if (cijena[sus] === undefined || nova < cijena[sus]) {
        cijena[sus] = nova; prethodna[sus] = id; hip.dodaj(nova, sus);
      }
    }
  }
  if (cijena[doZone] === undefined) return null;
  const put = [doZone];
  while (put[0] !== od) put.unshift(prethodna[put[0]]);
  return put;
}

// pokazatelji rute: duzina, vrijeme hoda, prosjecna temperatura povrsine, udio kroz visoko opterecenje
function opisRute(mreza, put, temp, klase) {
  let duzina = 0, sumaT = 0, nT = 0, visokih = 0;
  for (let i = 0; i < put.length; i++) {
    if (i) duzina += udaljenostM(mreza.centri[put[i - 1]], mreza.centri[put[i]]);
    if (temp[put[i]] !== null) { sumaT += temp[put[i]]; nT++; }
    if (klase[put[i]] === 2) visokih++;
  }
  return {
    duzinaKm: duzina / 1000,
    minuta: Math.round(duzina / 1000 / 4.5 * 60),        // 4,5 km/h prosjecan hod
    prosjekT: nT ? sumaT / nT : null,
    udioVisoko: Math.round((visokih / put.length) * 100),
  };
}

// ---------------------------------------------------------------- ruta po stvarnim ulicama (OpenStreetMap)
// Graf: cvorovi su tacke ulica (raskrsnice su tacke koje dijele vise ulica), grane su dionice ulica.
// Svaka dionica pripada zoni u kojoj joj je sredina; cijena dionice = duzina x tezina te zone
// (iste tezine iz baze znanja kao kod rute kroz zone). Koristi se samo najveci povezani dio mreze.

// brzo trazenje zone za tacku: zone se rasporede u kvadrate od oko 200 m
function napraviIndeksZona(mreza) {
  const kv = new Map(), kljuc = (lat, lng) => Math.floor(lat / 0.002) + "," + Math.floor(lng / 0.0027);
  for (const id in mreza.centri) {
    const [lat, lng] = mreza.centri[id], k = kljuc(lat, lng);
    if (!kv.has(k)) kv.set(k, []);
    kv.get(k).push(Number(id));
  }
  return (lat, lng) => {
    let najbolja = null, min = 160;
    const a = Math.floor(lat / 0.002), b = Math.floor(lng / 0.0027);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const id of kv.get((a + i) + "," + (b + j)) || []) {
        const d = udaljenostM([lat, lng], mreza.centri[id]);
        if (d < min) { min = d; najbolja = id; }
      }
    }
    return najbolja;
  };
}

function napraviMrezuUlica(nazivi, mreza) {
  if (!nazivi || !nazivi.ulice || !nazivi.ulice.length) return null;
  const zonaZa = napraviIndeksZona(mreza);
  const indeks = new Map(), lat = [], lng = [], susjedi = [];
  const cvor = (a, b) => {
    const k = a * 1e6 + b;            // cijeli brojevi (1e5) - iste tacke dviju ulica postaju isti cvor
    let id = indeks.get(k);
    if (id === undefined) { id = lat.length; indeks.set(k, id); lat.push(a / 1e5); lng.push(b / 1e5); susjedi.push([]); }
    return id;
  };
  for (const [klasa, , d] of nazivi.ulice) {
    if (klasa === 5) continue;          // servisni putevi (parkinzi, dvorista) se preskacu
    let a = 0, b = 0, prethodni = null;
    for (let i = 0; i < d.length; i += 2) {
      a += d[i]; b += d[i + 1];
      const id = cvor(a, b);
      if (prethodni !== null && prethodni !== id) {
        const duzina = udaljenostM([lat[prethodni], lng[prethodni]], [lat[id], lng[id]]);
        const zona = zonaZa((lat[prethodni] + lat[id]) / 2, (lng[prethodni] + lng[id]) / 2);
        susjedi[prethodni].push([id, duzina, zona]);
        susjedi[id].push([prethodni, duzina, zona]);
      }
      prethodni = id;
    }
  }
  // najveci povezani dio mreze (izolovane staze i dvorista se ne koriste za start i cilj)
  const dio = new Int32Array(lat.length).fill(-1);
  let najveci = -1, velicinaNajveceg = 0;
  for (let s = 0, oznaka = 0; s < lat.length; s++) {
    if (dio[s] !== -1) continue;
    const stek = [s]; dio[s] = oznaka; let n = 0;
    while (stek.length) {
      const c = stek.pop(); n++;
      for (const [x] of susjedi[c]) if (dio[x] === -1) { dio[x] = oznaka; stek.push(x); }
    }
    if (n > velicinaNajveceg) { velicinaNajveceg = n; najveci = oznaka; }
    oznaka++;
  }
  const glavni = [];
  for (let i = 0; i < lat.length; i++) if (dio[i] === najveci) glavni.push(i);
  return { lat, lng, susjedi, glavni };
}

function najbliziCvor(g, [la, ln]) {
  let najbolji = null, min = Infinity;
  for (const i of g.glavni) {
    const dl = g.lat[i] - la, dn = (g.lng[i] - ln) * 0.738; // cos(42,4°)
    const d = dl * dl + dn * dn;
    if (d < min) { min = d; najbolji = i; }
  }
  return { id: najbolji, udaljenost: udaljenostM([la, ln], [g.lat[najbolji], g.lng[najbolji]]) };
}

// tezinaZone(zona) -> faktor cijene dionice; vraca niz cvorova od starta do cilja
function dijkstraUlice(g, od, doCvora, tezinaZone) {
  const cijena = new Float64Array(g.lat.length).fill(Infinity), prethodni = new Int32Array(g.lat.length).fill(-1);
  const hip = new Hip();
  cijena[od] = 0; hip.dodaj(0, od);
  while (!hip.prazan) {
    const [c, id] = hip.uzmi();
    if (id === doCvora) break;
    if (c > cijena[id]) continue;
    for (const [sus, duzina, zona] of g.susjedi[id]) {
      const nova = c + duzina * tezinaZone(zona);
      if (nova < cijena[sus]) { cijena[sus] = nova; prethodni[sus] = id; hip.dodaj(nova, sus); }
    }
  }
  if (cijena[doCvora] === Infinity) return null;
  const put = [doCvora];
  while (put[0] !== od) put.unshift(prethodni[put[0]]);
  return put;
}

// pokazatelji rute ulicama: duzina, vrijeme hoda, temperatura povrsine (prosjek po duzini), udio duzine kroz visoko opterecenje
function opisRuteUlice(g, put, temp, klase) {
  let duzina = 0, sumaT = 0, duzinaT = 0, visoko = 0;
  for (let i = 1; i < put.length; i++) {
    const grana = g.susjedi[put[i - 1]].find(([x]) => x === put[i]);
    const [, d, zona] = grana;
    duzina += d;
    if (zona !== null && temp[zona] !== null) { sumaT += temp[zona] * d; duzinaT += d; }
    if (zona !== null && klase[zona] === 2) visoko += d;
  }
  return {
    duzinaKm: duzina / 1000,
    minuta: Math.round(duzina / 1000 / 4.5 * 60),
    prosjekT: duzinaT ? sumaT / duzinaT : null,
    udioVisoko: duzina ? Math.round((visoko / duzina) * 100) : 0,
  };
}

// ---------------------------------------------------------------- stanice za vodu na ruti
// Dijkstra od jednog cvora do svih (za rutu preko usputne stanice: od A do stanice + od stanice do B)
function dijkstraSvi(g, od, tezinaZone) {
  const n = g.lat.length, cijena = new Float64Array(n).fill(Infinity), metara = new Float64Array(n), prethodni = new Int32Array(n).fill(-1);
  const hip = new Hip();
  cijena[od] = 0; hip.dodaj(0, od);
  while (!hip.prazan) {
    const [c, id] = hip.uzmi();
    if (c > cijena[id]) continue;
    for (const [sus, duzina, zona] of g.susjedi[id]) {
      const nova = c + duzina * tezinaZone(zona);
      if (nova < cijena[sus]) { cijena[sus] = nova; metara[sus] = metara[id] + duzina; prethodni[sus] = id; hip.dodaj(nova, sus); }
    }
  }
  return { cijena, metara, prethodni };
}

function putDo(stablo, od, doCvora) {
  if (stablo.cijena[doCvora] === Infinity) return null;
  const put = [doCvora];
  while (put[0] !== od) put.unshift(stablo.prethodni[put[0]]);
  return put;
}

// stanice (prodavnice, cesme...) pridruzuju se najblizem cvoru ulicne mreze
function pridruziStanice(g, mjesta) {
  return mjesta.map(([naziv, lat, lng, vrsta]) => {
    const c = najbliziCvor(g, [lat, lng]);
    return { naziv, lat, lng, vrsta, cvor: c.id, odUlice: c.udaljenost };
  }).filter((s) => s.odUlice <= 80);
}

// stanice do 'doRute' metara od rute, sa udaljenoscu od starta (duz rute)
function staniceUzRutu(g, put, stanice, doRute) {
  const predjeno = [0];
  for (let i = 1; i < put.length; i++)
    predjeno.push(predjeno[i - 1] + udaljenostM([g.lat[put[i - 1]], g.lng[put[i - 1]]], [g.lat[put[i]], g.lng[put[i]]]));
  const ukupno = predjeno.at(-1), rezultat = [];
  for (const s of stanice) {
    let min = Infinity, gdje = 0;
    for (let i = 0; i < put.length; i++) {
      const d = udaljenostM([s.lat, s.lng], [g.lat[put[i]], g.lng[put[i]]]);
      if (d < min) { min = d; gdje = i; }
    }
    if (min <= doRute) rezultat.push({ ...s, odStarta: predjeno[gdje], udio: ukupno ? predjeno[gdje] / ukupno : 0, odRute: min });
  }
  // ista stanica moze biti upisana dvaput (npr. prodavnica i pumpa na istom mjestu) - zadrzi jednu po nazivu i mjestu
  const vidjeno = new Set();
  return rezultat.sort((a, b) => a.odStarta - b.odStarta).filter((s) => {
    const k = s.naziv + Math.round(s.odStarta / 50);
    return vidjeno.has(k) ? false : (vidjeno.add(k), true);
  });
}

// najpovoljnija ruta A -> stanica -> B, sa stanicom otprilike na pola puta (izmedju od i do dijela puta)
function rutaPrekoStanice(g, a, b, stanice, tezinaZone, od = 0.3, doDijela = 0.7) {
  const izA = dijkstraSvi(g, a, tezinaZone), izB = dijkstraSvi(g, b, tezinaZone);
  let najbolja = null;
  for (const s of stanice) {
    const ca = izA.cijena[s.cvor], cb = izB.cijena[s.cvor];
    if (!isFinite(ca) || !isFinite(cb)) continue;
    const udio = izA.metara[s.cvor] / (izA.metara[s.cvor] + izB.metara[s.cvor]); // dio puta u metrima
    if (udio < od || udio > doDijela) continue;
    if (!najbolja || ca + cb < najbolja.cijena) najbolja = { stanica: s, cijena: ca + cb };
  }
  if (!najbolja) return null;
  const prvi = putDo(izA, a, najbolja.stanica.cvor), drugi = putDo(izB, b, najbolja.stanica.cvor).reverse();
  return { put: prvi.concat(drugi.slice(1)), stanica: najbolja.stanica };
}
