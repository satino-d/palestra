// Regole della scheda: funzioni pure, senza pagina né memoria. Si provano con `node --test`.

export const GIORNO = 86400000;
export const PAUSA_RIDUCI = 21;  // giorni dall'ultima seduta: si riparte al 90%
export const PAUSA_RIPARTI = 35; // giorni dall'ultima seduta: si riparte dalla fase 1

const giorniFra = (a, b) => {
  const g = (d) => { const x = new Date(d); return Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()); };
  return Math.round((g(b) - g(a)) / GIORNO);
};

const cronologiche = (sedute) => [...sedute].sort((a, b) => new Date(a.inizio) - new Date(b.inizio));
const concluse = (sedute) => cronologiche(sedute.filter((s) => s.fine));

/** Massimale stimato (Epley). Il RIR si somma alle ripetizioni perché le serie non sono a cedimento. */
export function e1rm({ peso, reps, rir }) {
  return peso * (1 + (reps + (rir ?? 0)) / 30);
}

export function e1rmSeduta(seduta, id) {
  const serie = seduta.serie[id] ?? [];
  return serie.some((s) => s.peso > 0) ? Math.max(...serie.filter((s) => s.peso > 0).map(e1rm)) : null;
}

export function giorniDallUltima(sedute, oggi) {
  const ultima = concluse(sedute).at(-1);
  return ultima ? giorniFra(ultima.inizio, oggi) : null;
}

// Settimane da lunedì a domenica, contate dal calendario locale: il 5 gennaio 1970 era un lunedì.
const settimana = (d) => { const x = new Date(d); return Math.floor((Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) / GIORNO - 4) / 7); };

/** Settimane consecutive con almeno una seduta conclusa. Quella in corso non interrompe la serie finché non finisce. */
export function settimaneDiFila(sedute, oggi) {
  const fatte = new Set(concluse(sedute).map((s) => settimana(s.inizio)));
  const ora = settimana(oggi);
  const questa = fatte.has(ora);
  let n = 0;
  for (let k = questa ? ora : ora - 1; fatte.has(k); k--) n += 1;
  return { settimane: n, questa };
}

/** Un mese di calendario: `vuoti` caselle prima del giorno 1 (si parte da lunedì) e i giorni, con quelli allenati. `mese` va da 0 a 11. */
export function meseAllenamenti(sedute, anno, mese) {
  const fatti = new Set(concluse(sedute).map((s) => new Date(s.inizio))
    .filter((d) => d.getFullYear() === anno && d.getMonth() === mese).map((d) => d.getDate()));
  return {
    vuoti: (new Date(anno, mese, 1).getDay() + 6) % 7,
    giorni: Array.from({ length: new Date(anno, mese + 1, 0).getDate() }, (_, i) => ({ n: i + 1, fatto: fatti.has(i + 1) })),
  };
}

export const RECUPERO_EXTRA = 30; // secondi in più dopo una serie quasi al limite (RIR 0 o 1)
export function recupero(esercizio, rir) {
  return esercizio.recupero && rir !== null && rir <= 1 ? esercizio.recupero + RECUPERO_EXTRA : esercizio.recupero;
}

/** Nelle coppie il primo esercizio non ha recupero; se il compagno è finito o saltato, vale quello del blocco. */
export function recuperoDopo(esercizio, rir, prossimo, tutti) {
  if (esercizio.recupero || prossimo !== esercizio.id) return recupero(esercizio, rir);
  return recupero({ recupero: Math.max(...tutti.filter((e) => e.blocco === esercizio.blocco).map((e) => e.recupero)) }, rir);
}

/** Secondi di recupero ancora dovuti se, dopo un salto, tocca di nuovo all'ultimo esercizio fatto e il recupero non era partito. */
export function recuperoResiduo(tutti, seduta, prossimo, ora) {
  const [ultimo] = tutti.flatMap((e) => (seduta.serie[e.id] ?? []).filter((s) => s.ora).map((s) => ({ e, s }))).sort((a, b) => new Date(b.s.ora) - new Date(a.s.ora));
  if (!ultimo || ultimo.e.recupero || ultimo.e.id !== prossimo) return 0;
  return Math.max(0, recuperoDopo(ultimo.e, ultimo.s.rir, prossimo, tutti) - (new Date(ora) - new Date(ultimo.s.ora)) / 1000);
}

// ---------- Orologio della seduta ----------
// Stime: 4 secondi a ripetizione, 15 per spostarsi tra una serie e l'altra, 60 per preparare una macchina nuova.
const SECONDI_RIPETIZIONE = 4; const SECONDI_PASSAGGIO = 15; const SECONDI_MACCHINA = 60;
const TOLLERANZA = 3; // minuti oltre la durata prima di proporre di saltare qualcosa
export const SEDUTA_DIMENTICATA = 120; // minuti
export function secondiMancanti(esercizio, fase, fatte) {
  const r = esercizio.fasi[fase];
  const n = Math.max(0, r.serie - fatte);
  const lavoro = r.max * (esercizio.tenuta ? esercizio.tenuta + 1 : SECONDI_RIPETIZIONE) * (esercizio.perLato ? 2 : 1);
  return n * (lavoro + esercizio.recupero + SECONDI_PASSAGGIO) + (fatte || !n ? 0 : SECONDI_MACCHINA);
}
/** Minuti per gli esercizi rimasti. Senza il compagno di coppia, fra una serie e l'altra si conta il recupero del blocco. */
export function minutiMancanti(scheda, daFare, seduta) {
  const fatte = (e) => seduta.serie[e.id]?.length ?? 0;
  const restano = (e) => Math.max(0, e.fasi[seduta.fase].serie - fatte(e));
  const secondi = daFare.reduce((t, e) => {
    const vicini = daFare.filter((x) => x !== e && x.blocco === e.blocco).reduce((n, x) => n + restano(x), 0);
    const soste = e.recupero ? 0 : Math.max(0, restano(e) - vicini - 1);
    const recuperoBlocco = Math.max(...scheda.esercizi.filter((x) => x.blocco === e.blocco).map((x) => x.recupero));
    return t + secondiMancanti(e, seduta.fase, fatte(e)) + soste * recuperoBlocco;
  }, 0);
  return secondi / 60;
}
/** Minuti trascorsi (riscaldamento compreso, perché la seduta nasce alla prima serie), minuti che mancano e cosa saltare se è tardi. */
export function orologio(scheda, daFare, seduta, ora) {
  const fatte = (e) => seduta.serie[e.id]?.length ?? 0;
  const trascorsi = scheda.riscaldamento.minuti + 1 + Math.max(0, new Date(ora) - new Date(seduta.inizio)) / 60000;
  const esercizi = minutiMancanti(scheda, daFare, seduta);
  const mancano = esercizi + scheda.defaticamento.minuti;
  const ordine = (e) => scheda.esercizi.find((x) => x.id === gruppo(e))?.saltabile;
  const tardi = trascorsi + mancano > scheda.durata + TOLLERANZA;
  const salta = tardi ? daFare.filter((e) => ordine(e) && !fatte(e)).sort((a, b) => ordine(a) - ordine(b))[0] : null;
  return { trascorsi, mancano, tardi, salta: salta ? { id: salta.id, minuti: Math.round(esercizi - minutiMancanti(scheda, daFare.filter((e) => e !== salta), seduta)) } : null };
}

// ---------- Correzione di una seduta conclusa ----------
/** `righe`: id → serie con `peso`, `reps` e `rir` come testo (null = non previsto). Restituisce una seduta nuova o spiega cosa non va. */
export function correggiSeduta(seduta, righe, nome = (id) => id) {
  const serie = {};
  for (const [id, lista] of Object.entries(righe)) {
    const pronte = lista.map((x, i) => {
      const errore = (t) => { throw new Error(`${nome(id)}, serie ${i + 1}: ${t}`); };
      const peso = x.peso === null ? null : leggiNumero(x.peso);
      const reps = leggiNumero(x.reps);
      if (x.peso !== null && (!peso || peso > 500)) errore('il peso non è valido.');
      if (!reps || !Number.isInteger(reps) || reps > 100) errore('le ripetizioni non sono valide.');
      return { peso, reps, rir: x.rir === null ? null : Number(x.rir), ...(x.ora ? { ora: x.ora } : {}) };
    });
    if (pronte.length) serie[id] = pronte;
  }
  if (!Object.keys(serie).length) throw new Error('Non resta nessuna serie: per toglierla tutta usa «Elimina questa seduta».');
  return { ...seduta, serie };
}

/** La nota dell'ultima volta: non si va più indietro, perché una nota vecchia non dice com'è adesso. */
export function ultimaNota(sedute, id) {
  const s = concluse(sedute).filter((x) => x.serie[id]?.length || x.note?.[id]).at(-1);
  return s?.note?.[id] ? { data: s.inizio, testo: s.note[id] } : null;
}

/** Fase della prossima seduta: le prime N sono di tecnica; dopo una pausa lunga il conto riparte. */
export function faseCorrente(sedute, scheda, oggi) {
  const fatte = concluse(sedute);
  let conto = 0;
  fatte.forEach((s, i) => {
    if (i && giorniFra(fatte[i - 1].inizio, s.inizio) >= PAUSA_RIPARTI) conto = 0;
    conto += 1;
  });
  const pausa = giorniDallUltima(sedute, oggi);
  if (pausa !== null && pausa >= PAUSA_RIPARTI) conto = 0;
  let soglia = 0;
  for (const fase of scheda.fasi) {
    if (fase.sedute === null) return { id: fase.id, numero: conto - soglia + 1, totale: null };
    if (conto < soglia + fase.sedute) return { id: fase.id, numero: conto - soglia + 1, totale: fase.sedute };
    soglia += fase.sedute;
  }
  return { id: scheda.fasi.at(-1).id, numero: 1, totale: null };
}

/** Esercizio principale e alternativa allenano gli stessi muscoli: il gruppo prende l'id del principale. */
export const gruppo = (e) => e.alternativaDi ?? e.id;

/**
 * Esercizi della seduta, uno per gruppo. Vale quello già iniziato, poi quello scelto a mano, poi quello che non è
 * stato fatto l'ultima volta; se il gruppo non è mai stato fatto, quello segnato `primo` o il principale.
 */
export function esercizi(scheda, sedute, serie = {}, scelte = {}) {
  return [...new Set(scheda.esercizi.map(gruppo))].map((g) => {
    const membri = scheda.esercizi.filter((e) => gruppo(e) === g);
    const ultima = concluse(sedute).filter((s) => membri.some((e) => s.serie[e.id]?.length)).at(-1);
    return membri.find((e) => serie[e.id]?.length)
      ?? membri.find((e) => e.id === scelte[g])
      ?? (ultima && membri.find((e) => !ultima.serie[e.id]?.length))
      ?? membri.find((e) => e.primo) ?? membri[0];
  });
}

/** Prossimo esercizio: finisce un blocco prima di passare al successivo e alterna le coppie. */
export function prossimoEsercizio(scheda, fase, serie) {
  const blocchi = [...new Set(scheda.esercizi.map((e) => e.blocco))];
  for (const b of blocchi) {
    const aperti = scheda.esercizi.filter((e) => e.blocco === b && (serie[e.id]?.length ?? 0) < e.fasi[fase].serie);
    if (aperti.length) {
      return aperti.reduce((m, e) => ((serie[e.id]?.length ?? 0) < (serie[m.id]?.length ?? 0) ? e : m)).id;
    }
  }
  return null;
}

export function ultimaVolta(sedute, id) {
  return concluse(sedute).filter((s) => s.serie[id]?.length).at(-1) ?? null;
}

// ---------- Pesi della macchina ----------
/** Due esercizi sulla stessa macchina (`macchina` in scheda.json) condividono l'elenco dei pesi. */
export const macchina = (e) => e.macchina ?? e.id;

/** Legge i pesi scritti a mano: "5 11 18,5" oppure "5-50 ogni 5". Elenco ordinato, vuoto se non c'è nulla, null se non valido. */
export function leggiPesi(testo) {
  const pesi = [];
  const resto = String(testo).toLowerCase().replaceAll('kg', ' ').replace(/([\d.,]+)\s*-\s*([\d.,]+)\s*ogni\s*([\d.,]+)/g, (_, a, b, p) => {
    const [da, fino, ogni] = [a, b, p.replace(/[.,]$/, '')].map(leggiNumero);
    if (da === null || fino === null || !ogni || fino < da || (fino - da) / ogni > 200) return ' x ';
    for (let i = 0; da + i * ogni <= fino + 1e-9; i++) pesi.push(Math.round((da + i * ogni) * 100) / 100);
    return ' ';
  });
  for (const t of resto.split(/[;\s]+/)) if (t.replace(/,$/, '')) pesi.push(leggiNumero(t.replace(/,$/, '')));
  return pesi.every((p) => p > 0 && p <= 500) ? [...new Set(pesi)].sort((a, b) => a - b) : null;
}

/** Peso subito sopra o sotto. Senza elenco si va a tacche di `passo`; `null` se la macchina finisce lì. */
export function tacca(peso, verso, passo, pesi) {
  if (!pesi?.length) return peso + verso * passo > 0 ? peso + verso * passo : null;
  return (verso > 0 ? pesi.find((p) => p > peso) : pesi.findLast((p) => p < peso)) ?? null;
}

const piuVicino = (peso, lista) => lista.reduce((m, p) => (Math.abs(p - peso) < Math.abs(m - peso) ? p : m));

/** Il peso più alto che non supera quello chiesto. */
const arrotonda = (peso, passo, pesi) => (pesi?.length
  ? pesi.findLast((p) => p <= peso + 1e-9) ?? pesi[0]
  : Math.max(passo, Math.floor(peso / passo + 1e-9) * passo));

/** Circa il 10% in meno, sempre almeno una tacca; `null` se è già il peso più basso. */
function alleggerisci(peso, passo, pesi) {
  const sotto = [];
  for (let p = tacca(peso, -1, passo, pesi); p !== null && sotto.length < 200; p = tacca(p, -1, passo, pesi)) sotto.push(p);
  return sotto.length ? piuVicino(peso * 0.9, sotto) : null;
}

export const STALLO = 3; // sedute complete di fila allo stesso peso, senza migliorare

/** Fermo: nelle ultime tre sedute complete di fase 2, tutte allo stesso peso, ripetizioni più riserva non sono mai salite. */
export function fermo(esercizio, sedute) {
  const punti = [];
  for (const s of concluse(sedute).filter((x) => x.serie[esercizio.id]?.length).reverse()) {
    const serie = s.serie[esercizio.id];
    if (s.fase !== 2 || (punti.length && serie.at(-1).peso !== punti[0].peso)) break;
    const { serie: previste } = esercizio.fasi[2];
    const peso = serie.at(-1).peso;
    if (serie.length < previste || serie.some((x) => x.peso !== peso)) {
      if (!punti.length) return false; // l'ultima seduta è incompleta: non dice se sei fermo
      continue;
    }
    punti.push({ peso, valore: serie.slice(0, previste).reduce((t, x) => t + x.reps + (x.rir ?? 0), 0) });
    if (punti.length === STALLO) return punti.slice(0, -1).every((p) => p.valore <= punti.at(-1).valore);
  }
  return false;
}

/**
 * Peso proposto per la prossima seduta. `peso: null` significa: da trovare in palestra.
 * `pesi` è l'elenco dei pesi veri della macchina, se c'è.
 * `compagni` sono gli id dello stesso gruppo: se i muscoli hanno lavorato con l'alternativa, non è una pausa.
 */
export function suggerimento(esercizio, sedute, oggi, compagni = [esercizio.id], pesi = null) {
  const { passo } = esercizio;
  const vicino = (p) => (pesi?.length ? piuVicino(p, pesi) : p);
  const sali = (p, testo) => {
    const su = tacca(p, 1, passo, pesi);
    return su === null ? { peso: vicino(p), azione: 'tieni', testo: 'Sei al peso più alto della macchina: tienilo.' } : { peso: su, azione: 'sali', testo };
  };
  if (!esercizio.carico) return { peso: null, azione: 'nessuno', testo: '' };
  const ultima = ultimaVolta(sedute, esercizio.id);
  if (!ultima) return { peso: null, azione: 'trova', testo: 'Prima volta: parti leggero e trova il peso.' };

  const serie = ultima.serie[esercizio.id];
  const peso = serie.at(-1).peso;
  const pausa = Math.min(...compagni.map((id) => ultimaVolta(sedute, id)).filter(Boolean).map((s) => giorniFra(s.inizio, oggi)));
  if (pausa >= PAUSA_RIPARTI) {
    return { peso: null, azione: 'riparti', testo: 'Pausa lunga: riparti leggero e ritrova il peso.' };
  }
  if (pausa >= PAUSA_RIDUCI || giorniFra(ultima.inizio, oggi) >= PAUSA_RIPARTI) {
    return { peso: arrotonda(peso * 0.9, passo, pesi), azione: 'riduci', testo: 'Non lo fai da un po\': riparti da circa il 90%.' };
  }

  const regola = esercizio.fasi[ultima.fase];
  if (ultima.fase === 1) {
    return serie.at(-1).reps >= regola.max && serie.at(-1).rir > 4
      ? sali(peso, 'Era troppo leggero: sali di una tacca.')
      : { peso: vicino(peso), azione: 'tieni', testo: 'Tieni questo peso e cura la tecnica.' };
  }
  if (serie.some((s) => s.peso >= peso && s.reps < regola.min)) {
    const prima = concluse(sedute).flatMap((s) => s.serie[esercizio.id] ?? []).map((s) => s.peso).filter((p) => p < peso).at(-1);
    return { peso: vicino(prima ?? tacca(peso, -1, passo, pesi) ?? peso), azione: 'scendi', testo: `Sotto le ${regola.min} ripetizioni: torna al peso precedente.` };
  }
  const pronto = serie.length >= regola.serie && serie.every((s) => s.peso >= peso && s.reps >= regola.max && s.rir >= 2);
  if (pronto) return sali(peso, 'Tutte le serie al massimo: sali di una tacca.');
  if (fermo(esercizio, sedute)) {
    const giu = alleggerisci(peso, passo, pesi);
    return giu === null
      ? { peso: vicino(peso), azione: 'tieni', testo: `Fermo da ${STALLO} sedute, ma è già il peso più basso: cura la tecnica.` }
      : { peso: giu, azione: 'scarica', testo: `Fermo da ${STALLO} sedute: alleggerisci, poi risali una tacca alla volta.` };
  }
  return { peso: vicino(peso), azione: 'tieni', testo: `Tieni il peso e punta a ${regola.max} ripetizioni in ogni serie.` };
}

export function storicoEsercizio(sedute, id) {
  return concluse(sedute)
    .map((s) => ({ data: s.inizio, fase: s.fase, valore: e1rmSeduta(s, id) }))
    .filter((p) => p.valore !== null);
}

/** Indice di forza: media dei progressi di e1RM, base 100 alla prima seduta di fase 2 di ogni esercizio. */
export function indiceForza(sedute, scheda) {
  const esercizi = scheda.esercizi.filter((e) => e.indice);
  const base = {};
  const attuale = {};
  const punti = [];
  for (const s of concluse(sedute)) {
    if (s.fase < 2) continue;
    let nuovo = false;
    for (const e of esercizi) {
      const v = e1rmSeduta(s, e.id);
      if (v === null) continue;
      base[e.id] ??= v;
      attuale[e.id] = v;
      nuovo = true;
    }
    const ids = Object.keys(base);
    if (nuovo) punti.push({ data: s.inizio, fase: s.fase, valore: ids.reduce((t, id) => t + (attuale[id] / base[id]) * 100, 0) / ids.length });
  }
  return punti;
}

/**
 * Record di una seduta rispetto a quelle prima: più peso, oppure più ripetizioni con almeno lo stesso peso.
 * Le serie a cedimento (RIR 0) non contano, né oggi né nello storico, perché la scheda le evita. La prima volta non è un record.
 */
export function record(seduta, sedute, scheda) {
  const prima = concluse(sedute).filter((s) => new Date(s.inizio) < new Date(seduta.inizio));
  return scheda.esercizi.filter((e) => e.carico).flatMap((e) => {
    const oggi = (seduta.serie[e.id] ?? []).filter((s) => s.peso > 0 && s.rir !== 0).sort((a, b) => b.peso - a.peso || b.reps - a.reps);
    const storia = prima.flatMap((s) => s.serie[e.id] ?? []).filter((s) => s.peso > 0 && s.rir !== 0);
    if (!oggi.length || !storia.length) return [];
    const massimo = Math.max(...storia.map((s) => s.peso));
    if (oggi[0].peso > massimo) return [{ id: e.id, tipo: 'peso', peso: oggi[0].peso, reps: oggi[0].reps, prima: massimo }];
    for (const s of oggi) {
      if (!storia.some((x) => x.peso === s.peso)) continue;
      const migliore = Math.max(...storia.filter((x) => x.peso >= s.peso).map((x) => x.reps));
      if (s.reps > migliore) return [{ id: e.id, tipo: 'reps', peso: s.peso, reps: s.reps, prima: migliore }];
    }
    return [];
  });
}

/** Numeri della seduta conclusa: minuti dalla prima serie, serie fatte e previste, record. */
export function riepilogo(seduta, sedute, scheda) {
  const prima = sedute.filter((s) => new Date(s.inizio) < new Date(seduta.inizio));
  const previsti = esercizi(scheda, prima, seduta.serie);
  const fatte = (e) => seduta.serie[e.id]?.length ?? 0;
  return {
    minuti: Math.round((new Date(seduta.fine) - new Date(seduta.inizio)) / 60000),
    fatte: Object.values(seduta.serie).reduce((t, l) => t + l.length, 0),
    previste: previsti.reduce((t, e) => t + e.fasi[seduta.fase].serie, 0),
    nonFatti: previsti.filter((e) => !fatte(e)).map((e) => e.id),
    record: record(seduta, sedute, scheda),
  };
}

/** Legge un numero scritto all'italiana ("42,5"); null se non valido. */
export function leggiNumero(testo) {
  const t = String(testo).trim().replace(',', '.');
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

/** Pesi delle macchine nel backup: facoltativi, `null` nei backup che non li hanno. */
export function validaMacchine(dati) {
  if (dati?.macchine === undefined) return null;
  const errore = () => { throw new Error('Il backup contiene pesi delle macchine non validi.'); };
  if (typeof dati.macchine !== 'object' || dati.macchine === null || Array.isArray(dati.macchine)) errore();
  return Object.fromEntries(Object.entries(dati.macchine).map(([id, pesi]) => {
    const buoni = /^[a-z0-9-]+$/.test(id) && Array.isArray(pesi) && pesi.length > 0
      && pesi.every((p, i) => typeof p === 'number' && p > 0 && p <= 500 && (!i || p > pesi[i - 1]));
    return buoni ? [id, [...pesi]] : errore();
  }));
}

export const LUNGHEZZA_NOTA = 300;
const testi = (x, cosa) => {
  const errore = () => { throw new Error(`Il backup contiene ${cosa} non valide.`); };
  if (typeof x !== 'object' || x === null || Array.isArray(x)) errore();
  return Object.fromEntries(Object.entries(x).map(([id, t]) => (
    /^[a-z0-9-]+$/.test(id) && typeof t === 'string' && t.length <= LUNGHEZZA_NOTA ? [id, t] : errore())));
};
/** Regolazioni delle macchine nel backup: facoltative, `null` nei backup che non le hanno. */
export const validaRegolazioni = (dati) => (dati?.regolazioni === undefined ? null : testi(dati.regolazioni, 'regolazioni'));

/** Controlla un backup prima di importarlo: restituisce una copia pulita o lancia un errore leggibile. */
export function validaBackup(dati) {
  const errore = (m) => { throw new Error(m); };
  if (dati?.app !== 'palestra' || dati.versione !== 1) errore('Non è un backup di questa app.');
  if (!Array.isArray(dati.sedute)) errore('Nel backup mancano le sedute.');
  const data = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : errore('Il backup contiene una data non valida.'));
  const numero = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : errore('Il backup contiene un numero non valido.'));
  const sedute = dati.sedute.map((s) => {
    if (!s || typeof s.serie !== 'object' || s.serie === null) errore('Il backup contiene una seduta non valida.');
    if (s.fase !== 1 && s.fase !== 2) errore('Il backup contiene una fase non valida.');
    const serie = {};
    for (const [id, lista] of Object.entries(s.serie)) {
      if (!/^[a-z0-9-]+$/.test(id) || !Array.isArray(lista)) errore('Il backup contiene un esercizio non valido.');
      serie[id] = lista.map((x) => ({
        peso: x?.peso === null ? null : numero(x?.peso),
        reps: numero(x?.reps),
        rir: x?.rir === null ? null : numero(x?.rir),
        ...(x?.ora === undefined ? {} : { ora: data(x.ora) }), // fine della serie; manca nei backup fino al 27/12/2026
      }));
    }
    return { inizio: data(s.inizio), fine: s.fine === null ? null : data(s.fine), fase: s.fase, serie, ...(s.note === undefined ? {} : { note: testi(s.note, 'note') }) };
  });
  if (new Set(sedute.map((s) => s.inizio)).size !== sedute.length) errore('Il backup contiene sedute doppie.');
  if (sedute.filter((s) => !s.fine).length > 1) errore('Il backup contiene più sedute aperte.');
  return sedute;
}

// ---------- Backup ----------
/** Sedute concluse dopo l'ultima esportazione; `modificato` copre eliminazioni e importazioni, che le date non mostrano. */
export function statoBackup(sedute, ultimo, modificato) {
  const nuove = sedute.filter((s) => s.fine && (!ultimo || s.fine > ultimo)).length;
  return { nuove, ultimo, daEsportare: nuove > 0 || modificato };
}
