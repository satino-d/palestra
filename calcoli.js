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

const arrotonda = (peso, passo) => Math.max(passo, Math.floor(peso / passo + 1e-9) * passo);

/**
 * Peso proposto per la prossima seduta. `peso: null` significa: da trovare in palestra.
 * `compagni` sono gli id dello stesso gruppo: se i muscoli hanno lavorato con l'alternativa, non è una pausa.
 */
export function suggerimento(esercizio, sedute, oggi, compagni = [esercizio.id]) {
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
    return { peso: arrotonda(peso * 0.9, esercizio.passo), azione: 'riduci', testo: 'Non lo fai da un po\': riparti da circa il 90%.' };
  }

  const regola = esercizio.fasi[ultima.fase];
  if (ultima.fase === 1) {
    return serie.at(-1).reps >= regola.max && serie.at(-1).rir > 4
      ? { peso: peso + esercizio.passo, azione: 'sali', testo: 'Era troppo leggero: sali di una tacca.' }
      : { peso, azione: 'tieni', testo: 'Tieni questo peso e cura la tecnica.' };
  }
  if (serie.some((s) => s.peso >= peso && s.reps < regola.min)) {
    const prima = concluse(sedute).flatMap((s) => s.serie[esercizio.id] ?? []).map((s) => s.peso).filter((p) => p < peso).at(-1);
    return { peso: prima ?? Math.max(esercizio.passo, peso - esercizio.passo), azione: 'scendi', testo: `Sotto le ${regola.min} ripetizioni: torna al peso precedente.` };
  }
  const pronto = serie.length >= regola.serie && serie.every((s) => s.peso >= peso && s.reps >= regola.max && s.rir >= 2);
  return pronto
    ? { peso: peso + esercizio.passo, azione: 'sali', testo: 'Tutte le serie al massimo: sali di una tacca.' }
    : { peso, azione: 'tieni', testo: `Tieni il peso e punta a ${regola.max} ripetizioni in ogni serie.` };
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

/** Legge un numero scritto all'italiana ("42,5"); null se non valido. */
export function leggiNumero(testo) {
  const t = String(testo).trim().replace(',', '.');
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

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
    return { inizio: data(s.inizio), fine: s.fine === null ? null : data(s.fine), fase: s.fase, serie };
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
