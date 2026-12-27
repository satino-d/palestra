import * as c from './calcoli.js';

const VERSIONE = '2026-12-27.7'; // da cambiare a ogni pubblicazione, poi `npm run prepara`

const CHIAVE = 'palestra';
const CHIAVE_BACKUP = 'palestra-ultimo-backup';
const CHIAVE_MODIFICATO = 'palestra-backup-superato'; // sedute eliminate o importate dopo l'ultima esportazione
const CHIAVE_SUONO = 'palestra-suono-sempre';
const vista = document.getElementById('vista');
const barraTimer = document.getElementById('timer');

const kg = (n) => n.toLocaleString('it-IT', { maximumFractionDigits: 2 });
const intero = (n) => Math.round(n).toLocaleString('it-IT');
const giorno = (d) => new Date(d).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
const breve = (d) => new Date(d).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: '2-digit' });
const sicuro = (t) => String(t).replace(/[&<>"']/g, (x) => `&#${x.charCodeAt(0)};`);

let scheda;
let sedute = [];
let macchine = {};           // pesi veri di ogni macchina, scritti da chi usa l'app
let regolazioni = {};        // sedile, schienale e simili, per esercizio
let avviso = '';
let nonSalvato = false;     // l'ultimo salvataggio è fallito: i dati sono solo in memoria
let pagina = 'oggi';
let calendarioAperto = false;
let meseScelto = 0;          // calendario: 0 = mese corrente, -1 = quello prima
let conclusa = null;        // inizio della seduta appena conclusa, per il riepilogo
let aperto = null;          // esercizio espanso
let bozze = {};             // valori scritti e non ancora registrati
const saltati = new Set();  // esercizi saltati in questa seduta
let correzione = null;      // seduta conclusa che si sta correggendo: { inizio, righe, errore }
let scelte = {};            // alternative scelte a mano per questa seduta

// ---------- Memoria ----------
function carica() {
  let grezzo = null;
  try {
    grezzo = localStorage.getItem(CHIAVE);
    if (grezzo) {
      const dati = JSON.parse(grezzo);
      [sedute, macchine, regolazioni] = [c.validaBackup(dati), c.validaMacchine(dati) ?? {}, c.validaRegolazioni(dati) ?? {}];
    }
  } catch {
    if (grezzo) try { localStorage.setItem(`${CHIAVE}-danneggiato`, grezzo); } catch { /* memoria non disponibile */ }
    avviso = 'Non riesco a leggere i dati salvati. Se hai un backup, importalo dalla sezione Dati.';
  }
}
function salva() {
  try {
    localStorage.setItem(CHIAVE, JSON.stringify(pacchetto()));
    nonSalvato = false;
    return true;
  } catch {
    nonSalvato = true;
    avviso = 'ATTENZIONE: non riesco a salvare. Esporta subito un backup dalla sezione Dati.';
    return false;
  }
}
const leggiChiave = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const statoBackup = () => c.statoBackup(sedute, leggiChiave(CHIAVE_BACKUP), leggiChiave(CHIAVE_MODIFICATO) === '1');
const segnaModificato = () => { try { localStorage.setItem(CHIAVE_MODIFICATO, '1'); } catch { /* memoria non disponibile */ } };
const pacchetto = () => ({ app: 'palestra', versione: 1, sedute, macchine, regolazioni });

// ---------- Stato ----------
const inCorso = () => sedute.find((s) => !s.fine);
const adesso = () => new Date().toISOString();
const faseAttuale = () => inCorso()?.fase ?? c.faseCorrente(sedute, scheda, adesso()).id;
const serieDi = (id) => inCorso()?.serie[id] ?? [];
const esercizio = (id) => scheda.esercizi.find((e) => e.id === id);
const nomeDi = (id) => esercizio(id)?.nome ?? id;
const diOggi = () => c.esercizi(scheda, sedute, inCorso()?.serie, scelte);
const compagni = (e) => scheda.esercizi.filter((x) => c.gruppo(x) === c.gruppo(e)).map((x) => x.id);
const pesiDi = (e) => macchine[c.macchina(e)] ?? null;
const suggerito = (e) => c.suggerimento(e, sedute, adesso(), compagni(e), pesiDi(e));
const prossimo = (serie = inCorso()?.serie ?? {}) => c.prossimoEsercizio(
  { ...scheda, esercizi: diOggi().filter((e) => !saltati.has(e.id)) }, faseAttuale(), serie);
/** Che cosa succede dopo aver registrato la prossima serie: stesse regole di `registra`. */
function testoPoi(e) {
  const poi = prossimo({ ...inCorso()?.serie, [e.id]: [...serieDi(e.id), {}] });
  if (!poi) return 'Poi hai finito gli esercizi.';
  const riposo = c.recuperoDopo(e, bozza(e).rir, poi, diOggi());
  const nome = `${esercizio(poi).sigla} · ${esercizio(poi).nome}`;
  if (!riposo) return `Poi subito ${nome}.`;
  return `Poi recupera ${riposo} s${poi === e.id ? ' e ripeti' : `, quindi ${nome}`}.`;
}

function bozza(e) {
  if (!bozze[e.id]) {
    const regola = e.fasi[faseAttuale()];
    const fatta = serieDi(e.id).at(-1);
    const peso = fatta ? fatta.peso : suggerito(e).peso;
    bozze[e.id] = { peso: peso === null ? '' : String(peso).replace('.', ','), reps: String(fatta?.reps ?? regola.min), rir: null };
  }
  return bozze[e.id];
}

const unaSerie = (e, s) => `${s.peso === null ? '' : `${kg(s.peso)} kg × `}${s.reps}${e?.perLato ? ' per lato' : ''}${s.rir === null ? '' : ` · RIR ${s.rir === 5 ? '5+' : s.rir}`}`;

// ---------- Oggi ----------
function cartaEsercizio(e) {
  const regola = e.fasi[faseAttuale()];
  const fatte = serieDi(e.id);
  const espanso = aperto === e.id;
  const reps = regola.min === regola.max ? regola.max : `${regola.min}-${regola.max}`;
  const prescrizione = `${regola.serie} × ${reps}${e.perLato ? ' per lato' : ''}${e.tenuta ? `, ${e.tenuta} s di tenuta` : ''}`;
  const ultima = c.ultimaVolta(sedute, e.id);
  const nuovo = !ultima && !fatte.length; // la prima volta: foto grande e istruzioni aperte; poi lasciano spazio ai comandi
  const foto = (classe) => `<img class="foto ${classe}" src="${sicuro(e.foto)}" alt="${sicuro(e.nome)}: posizione dell'esercizio" width="960" height="720" loading="lazy">`;
  const fotoGrande = espanso && e.foto && nuovo;
  let corpo = '';
  if (espanso) {
    const b = bozza(e);
    const sugg = suggerito(e);
    const nota = c.ultimaNota(sedute, e.id);
    const altro = esercizio(compagni(e).find((id) => id !== e.id));
    const comeSiFa = `<details ${nuovo ? 'open' : ''}><summary>Come si fa</summary>${!nuovo && e.foto ? foto('dentro') : ''}
      ${e.secondari ? `<p class="tenue">Lavorano anche: ${sicuro(e.secondari)}.</p>` : ''}<ul>${e.istruzioni.map((t) => `<li>${sicuro(t)}</li>`).join('')}</ul></details>`;
    const n = b.indice ?? fatte.length;
    const scorse = ultima?.serie[e.id];
    const azioni = `${altro && !fatte.length ? `<button class="secondario" data-cambia="${altro.id}">Cambia con: ${sicuro(altro.nome)}</button>` : ''}
      ${fatte.length < regola.serie ? '<button class="secondario" data-salta>Salta per oggi</button>' : ''}`.trim();
    corpo = `
      ${nuovo ? comeSiFa : ''}
      ${regolazioni[e.id] ? `<p class="regolazioni"><span class="forte">Regolazioni:</span> ${sicuro(regolazioni[e.id])}</p>` : ''}
      ${nota ? `<p class="nota"><span class="forte">Nota del ${breve(nota.data)}:</span> ${sicuro(nota.testo)}</p>` : ''}
      ${sugg.testo ? `<p class="forte">${sugg.peso === null ? '' : `Oggi ${kg(sugg.peso)} kg. `}${sugg.testo}</p>` : ''}
      ${e.serieDiProva && !nuovo && !fatte.length ? '<p>Prima fanne una leggera di prova.</p>' : ''}
      ${scorse ? `<details class="scorsa"><summary>${scorse[n] ? `Volta scorsa, serie ${n + 1}: ${unaSerie(null, scorse[n])}` : `Volta scorsa: ${scorse.length} serie`}</summary>
        <p class="tenue">${breve(ultima.inizio)}${e.perLato ? ', per lato' : ''}:<br>${scorse.map((s, i) => `${i + 1}. ${unaSerie(null, s)}`).join('<br>')}</p></details>` : ''}
      ${fatte.length ? `<div class="serie">${fatte.map((s, i) => `<button data-togli="${i}" aria-label="Correggi la serie ${i + 1}" aria-pressed="${b.indice === i}">${i + 1}. ${unaSerie(e, s)} ✎</button>`).join('')}</div>` : ''}
      ${e.carico ? campo('peso', 'Peso (kg)', b.peso, 'decimal') : ''}
      ${campo('reps', e.perLato ? 'Ripetizioni per lato' : 'Ripetizioni', b.reps, 'numeric')}
      ${e.carico ? `<p class="domanda">Quante ne avresti ancora fatte? (RIR)</p>
      <div class="rir">${[0, 1, 2, 3, 4, 5].map((n) => `<button data-rir="${n}" aria-pressed="${b.rir === n}">${n === 5 ? '5+' : n}</button>`).join('')}</div>` : ''}
      <div class="errore" role="alert"></div>
      ${b.indice === undefined
        ? `<button class="primario" data-registra>Registra serie ${fatte.length + 1}${fatte.length < regola.serie ? ` di ${regola.serie}` : ' (extra)'}</button><p class="poi tenue" role="status">${sicuro(testoPoi(e))}</p>`
        : `<button class="primario" data-registra>Salva la serie ${b.indice + 1} corretta</button>
      <button class="secondario" data-annulla-serie>Annulla la correzione</button>
      <button class="pericolo" data-elimina-serie>Elimina la serie ${b.indice + 1}</button>`}
      ${nuovo ? '' : comeSiFa}
      ${azioni && b.indice === undefined ? `<details><summary>Altre azioni</summary>${azioni}</details>` : ''}
      ${cartaNote(e)}
      ${e.carico ? cartaPesi(e) : ''}`;
  }
  return `<section class="carta ${fatte.length >= regola.serie ? 'fatto' : ''} ${espanso ? 'attivo' : ''}" data-es="${e.id}">
    ${fotoGrande ? foto('') : ''}
    <button class="testa" data-apri aria-expanded="${espanso}">
      ${!fotoGrande && e.foto ? `<span class="mini"><img src="${sicuro(e.foto)}" alt="" width="960" height="720" loading="lazy"><span class="sigla">${e.sigla}</span></span>` : `<span class="sigla">${e.sigla}</span>`}
      <span><h2>${sicuro(e.nome)}</h2>${e.muscoli ? `<span class="muscoli">${sicuro(e.muscoli)}</span>` : ''}<span class="dose">${prescrizione}${saltati.has(e.id) ? ' · saltato' : ''}</span></span>
      <span class="tacche" role="img" aria-label="${fatte.length} serie su ${regola.serie}">${Array.from({ length: Math.max(regola.serie, fatte.length) }, (_, i) => `<i class="${i < fatte.length ? 'piena' : ''}"></i>`).join('')}</span>
    </button>${espanso && inCorso() ? `<div id="ritardo" role="status">${testoRitardo()}</div>` : ''}${corpo}</section>`;
}

function cartaNote(e) {
  const area = (tipo, etichetta, esempio, valore) => `<label for="${tipo}-${e.id}">${etichetta}</label>
    <textarea id="${tipo}-${e.id}" data-testo="${tipo}" rows="2" maxlength="${c.LUNGHEZZA_NOTA}" placeholder="${esempio}">${sicuro(valore ?? '')}</textarea>`;
  return `<details class="pesi"><summary>Note e regolazioni</summary>
    ${e.carico ? area('regolazioni', 'Regolazioni della macchina, valgono ogni volta', 'Sedile 4, schienale 2', regolazioni[e.id]) : ''}
    ${inCorso() ? area('note', 'Com\'è andata oggi', 'Per esempio: ginocchio ok', inCorso().note?.[e.id]) : '<p class="tenue">La nota di oggi si può scrivere dopo la prima serie della seduta.</p>'}
    <p class="tenue">Si salvano mentre scrivi.</p></details>`;
}

function salvaTesto(e, tipo, valore) {
  const s = inCorso();
  if (tipo === 'note' && !s) return;
  const dove = tipo === 'note' ? (s.note ??= {}) : regolazioni;
  const testo = valore.trim().slice(0, c.LUNGHEZZA_NOTA);
  if (testo) dove[e.id] = testo; else delete dove[e.id];
  if (s?.note && !Object.keys(s.note).length) delete s.note;
  if (tipo === 'regolazioni') segnaModificato();
  salva();
}

function cartaPesi(e) {
  const pesi = pesiDi(e);
  const altri = scheda.esercizi.filter((x) => x.id !== e.id && c.macchina(x) === c.macchina(e));
  return `<details class="pesi"><summary>Pesi della macchina${pesi ? '' : ': da scrivere'}</summary>
    <p>${pesi ? `Ora: ${pesi.map(kg).join(' · ')} kg.` : `Per ora vado a tacche di ${kg(e.passo)} kg, che sono un'ipotesi.`}${altri.length ? ` Valgono anche per: ${altri.map((x) => sicuro(x.nome)).join(', ')}.` : ''}</p>
    <label for="pesi-${e.id}">Scrivili separati da uno spazio, per esempio «5 11 18,5» o «5-50 ogni 5»</label>
    <textarea id="pesi-${e.id}" rows="2" autocomplete="off">${pesi ? pesi.map((p) => String(p).replace('.', ',')).join(' ') : ''}</textarea>
    <div class="errore" role="alert"></div>
    <button class="secondario" data-salva-pesi>Salva i pesi</button></details>`;
}

function salvaPesi(e, riquadro) {
  const pesi = c.leggiPesi(riquadro.querySelector('textarea').value);
  if (!pesi) { riquadro.querySelector('.pesi .errore').textContent = 'Non capisco: solo numeri fino a 500, separati da uno spazio.'; return; }
  if (pesi.length) macchine[c.macchina(e)] = pesi; else delete macchine[c.macchina(e)];
  // Il peso proposto si ricalcola, ma non si tocca un esercizio già iniziato.
  for (const x of scheda.esercizi) if (c.macchina(x) === c.macchina(e) && !serieDi(x.id).length) delete bozze[x.id];
  segnaModificato(); salva(); disegna();
}

const campo = (nome, etichetta, valore, tastiera) => `<div class="campo">
  <label for="c-${nome}">${etichetta}</label>
  <button data-passo="-1" data-campo="${nome}" aria-label="Diminuisci">−</button>
  <input id="c-${nome}" data-campo="${nome}" inputmode="${tastiera}" autocomplete="off" value="${sicuro(valore)}">
  <button data-passo="1" data-campo="${nome}" aria-label="Aumenta">+</button></div>`;

function anello(fatte, previste) {
  const giro = 2 * Math.PI * 34;
  return `<svg class="anello" viewBox="0 0 80 80" role="img" aria-label="${fatte} serie su ${previste}">
    <circle cx="40" cy="40" r="34"/><circle class="arco" cx="40" cy="40" r="34" stroke-dasharray="${giro}" stroke-dashoffset="${giro * (1 - fatte / previste)}" ${fatte ? '' : 'visibility="hidden"'}/>
    <text x="40" y="40">${fatte}/${previste}</text><text class="piccolo" x="40" y="55">serie</text></svg>`;
}

/** La data in copertina, con l'icona che apre il calendario. */
const dataConCalendario = (d) => `<button class="data" data-calendario aria-haspopup="dialog" aria-label="${giorno(d)}, apri il calendario degli allenamenti">
  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 2.5v5M16 2.5v5"/><circle cx="12" cy="15.5" r="2.5"/></svg>${giorno(d)}</button>`;

function calendario() {
  if (!calendarioAperto) return '';
  const oggi = new Date();
  const primo = new Date(oggi.getFullYear(), oggi.getMonth() + meseScelto, 1);
  const { vuoti, giorni } = c.meseAllenamenti(sedute, primo.getFullYear(), primo.getMonth());
  const fatti = giorni.filter((g) => g.fatto).map((g) => g.n);
  const inizi = sedute.filter((s) => s.fine).map((s) => new Date(s.inizio));
  const nome = primo.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
  const freccia = (verso, segno, testo, attiva) => `<button data-mese="${verso}" aria-label="${testo}" ${attiva ? '' : 'disabled'}>${segno}</button>`;
  return `<dialog id="calendario" class="calendario" aria-label="Calendario degli allenamenti">
    <div class="mese">${freccia(-1, '‹', 'Mese precedente', inizi.some((d) => d < primo))}<h2>${nome}</h2>${freccia(1, '›', 'Mese successivo', meseScelto < 0)}</div>
    <div class="giorni" role="img" aria-label="${nome}: ${fatti.length ? `allenamento il ${fatti.join(', ')}` : 'nessun allenamento'}">
      ${['L', 'M', 'M', 'G', 'V', 'S', 'D'].map((g) => `<b>${g}</b>`).join('')}${'<span></span>'.repeat(vuoti)}${giorni.map((g) => `<span class="${g.fatto ? 'fatto' : ''}${meseScelto === 0 && g.n === oggi.getDate() ? ' oggi' : ''}">${g.n}</span>`).join('')}
    </div>
    <p>${fatti.length === 1 ? '1 allenamento' : `${fatti.length || 'Nessun'} allenament${fatti.length ? 'i' : 'o'}`} in questo mese</p>
    <button class="chiudi" data-calendario>Chiudi</button></dialog>`;
}

// ---------- Orologio della seduta ----------
function statoOrologio() {
  const s = inCorso();
  return s ? c.orologio(scheda, diOggi().filter((e) => !saltati.has(e.id)), s, adesso()) : null;
}
function testoOrologio() {
  const o = statoOrologio();
  if (!o) return '';
  if (o.trascorsi > c.SEDUTA_DIMENTICATA) return 'Seduta ancora aperta: ricordati di concluderla.';
  const fine = new Date(Date.now() + o.mancano * 60000).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  return `Minuto ${Math.floor(o.trascorsi)} di ${scheda.durata}, <span class="intero">fine verso le ${fine}</span>`;
}
function testoRitardo() {
  const o = statoOrologio();
  if (!o?.salta || o.trascorsi > c.SEDUTA_DIMENTICATA) return '';
  return `<p class="nota"><span class="forte">Sei in ritardo di circa ${Math.round(o.trascorsi + o.mancano - scheda.durata)} minuti.</span></p>
    <button class="secondario" data-salta-ora="${o.salta.id}">Salta ${sicuro(nomeDi(o.salta.id))} <span class="intero">(circa ${o.salta.minuti} min)</span></button>`;
}
function aggiornaOrologio() {
  if (pagina !== 'oggi' || !inCorso()) return;
  for (const [id, testo] of [['orologio', testoOrologio()], ['ritardo', testoRitardo()]]) {
    const p = document.getElementById(id);
    if (p && p.dataset.ultimo !== testo) { p.innerHTML = testo; p.dataset.ultimo = testo; }
  }
}

function vistaOggi() {
  const corrente = inCorso();
  const f = c.faseCorrente(sedute, scheda, adesso());
  const fase = scheda.fasi.find((x) => x.id === faseAttuale());
  const pausa = c.giorniDallUltima(sedute, adesso());
  const { settimane, questa } = c.settimaneDiFila(sedute, adesso());
  const oggi = diOggi();
  const previste = oggi.reduce((t, e) => t + e.fasi[fase.id].serie, 0);
  const fatte = oggi.reduce((t, e) => t + Math.min(serieDi(e.id).length, e.fasi[fase.id].serie), 0);
  return `<header class="copertina">
      <div>${dataConCalendario(corrente?.inizio ?? adesso())}
        <h1>${corrente ? 'Seduta in corso' : sicuro(scheda.titolo)}</h1>
        <p><span class="etichetta">${sicuro(fase.nome)}</span> <span class="intero">seduta ${f.numero}${f.totale ? ` di ${f.totale}` : ''}</span></p>
        ${corrente ? `<p id="orologio">${testoOrologio()}</p>` : ''}</div>
      ${anello(fatte, previste)}
    </header>
    ${fase.obiettivo ? `<p>${sicuro(fase.obiettivo)}</p>` : ''}
    ${!corrente && pausa !== null ? `<p class="tenue">Ultima seduta: ${pausa === 0 ? 'oggi' : pausa === 1 ? 'ieri' : `${pausa} giorni fa`}.</p>` : ''}
    ${settimane ? `<p class="forte">${settimane === 1 ? '1 settimana' : `${settimane} settimane di fila`}${questa ? ', questa compresa.' : `. ${corrente ? 'Con questa seduta' : 'Con una seduta entro domenica'} diventano ${settimane + 1}.`}</p>` : ''}
    ${calendario()}
    ${!corrente && statoBackup().daEsportare ? `<div class="carta"><h2>Backup da esportare</h2><p>${testoBackup()}</p><button class="secondario" data-vai="dati">Vai a Dati</button></div>` : ''}
    <div class="carta"><h2>Riscaldamento, ${scheda.riscaldamento.minuti} minuti</h2><p>${sicuro(scheda.riscaldamento.testo)}</p></div>
    ${oggi.map(cartaEsercizio).join('')}
    <div class="carta"><h2>Defaticamento, ${scheda.defaticamento.minuti} minuti</h2><p>${sicuro(scheda.defaticamento.testo)}</p></div>
    <p class="tenue">${sicuro(scheda.avvertenza)}</p>
    ${corrente ? '<button class="primario" data-concludi>Concludi la seduta</button>' : ''}`;
}

function registra(e, riquadro) {
  const b = bozza(e);
  const peso = e.carico ? c.leggiNumero(b.peso) : null;
  const reps = c.leggiNumero(b.reps);
  const errore = (t) => { riquadro.querySelector('.errore').textContent = t; };
  if (e.carico && !peso) return errore('Scrivi il peso.');
  if (!reps || !Number.isInteger(reps)) return errore('Scrivi le ripetizioni.');
  if (e.carico && b.rir === null) return errore('Tocca quante ne avresti ancora fatte.');
  if (b.indice !== undefined) { // correzione: stessa posizione e stessa ora, il recupero non riparte
    const serie = serieDi(e.id);
    serie[b.indice] = { ...serie[b.indice], peso, reps, rir: e.carico ? b.rir : null };
    return fineCorrezioneSerie(e);
  }
  let s = inCorso();
  if (!s) {
    s = { inizio: adesso(), fine: null, fase: faseAttuale(), serie: {} };
    sedute.push(s);
    navigator.storage?.persist?.();
  }
  (s.serie[e.id] ??= []).push({ peso, reps, rir: e.carico ? b.rir : null, ora: adesso() });
  salva();
  aperto = prossimo();
  const riposo = c.recuperoDopo(e, b.rir, aperto, diOggi());
  b.rir = null;
  if (riposo) avviaTimer(riposo); else fermaTimer();
  tieniAcceso();
  disegna();
  mostraAperto();
}

function fineCorrezioneSerie(e) {
  delete bozze[e.id];
  salva();
  aperto = prossimo() ?? '';
  disegna();
  mostraAperto();
}

/** Dopo un salto: se tocca di nuovo all'ultimo esercizio fatto, parte il recupero che manca. */
function dopoSalto() {
  aperto = prossimo() ?? '';
  const resto = inCorso() ? c.recuperoResiduo(diOggi(), inCorso(), aperto, adesso()) : 0;
  if (resto > 0) avviaTimer(resto);
  disegna(); mostraAperto();
}

function concludi() {
  const s = inCorso();
  const mancano = prossimo();
  if (mancano && !confirm(`Manca ancora: ${nomeDi(mancano)}. Concludi lo stesso?`)) return;
  const piena = Object.values(s.serie).some((x) => x.length);
  if (piena) s.fine = adesso(); else sedute = sedute.filter((x) => x !== s);
  conclusa = piena ? s.inizio : null;
  salva();
  bozze = {}; scelte = {}; saltati.clear(); aperto = null;
  fermaTimer();
  blocco?.release?.(); blocco = null;
  pagina = piena ? 'riepilogo' : 'oggi';
  disegna();
  scrollTo(0, 0);
}

const mostraAperto = () => document.querySelector('.attivo')?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });

// ---------- Recupero ----------
let durataTimer = 1; let fineTimer = 0; let ticchettio; let suonato = false; let audio; let blocco;
function avviaTimer(secondi) {
  fineTimer = Date.now() + secondi * 1000; durataTimer = Math.max(secondi, 1); suonato = false;
  preparaAudio();
  clearInterval(ticchettio);
  ticchettio = setInterval(aggiornaTimer, 250);
  barraTimer.innerHTML = '<output></output><button data-timer="30">+30 s</button><button data-timer="0">Chiudi</button>';
  barraTimer.hidden = false;
  barraTimer.classList.remove('finito');
  aggiornaTimer();
}
function aggiornaTimer() {
  const resto = Math.ceil((fineTimer - Date.now()) / 1000);
  const tempo = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  barraTimer.querySelector('output').textContent = resto > 0 ? `Recupero ${tempo(resto)}` : `Vai! +${tempo(-resto)}`;
  barraTimer.style.setProperty('--resto', Math.max(0, Math.min(1, (fineTimer - Date.now()) / 1000 / durataTimer)));
  if (resto <= 0 && !suonato) { suonato = true; barraTimer.classList.add('finito'); suona(); }
  if (resto <= -600) clearInterval(ticchettio); // dopo 10 minuti smette di contare
}
function fermaTimer() { clearInterval(ticchettio); barraTimer.hidden = true; }
// Su iPhone il suono parte solo se l'audio è stato avviato da un tocco, e la modalità silenziosa lo spegne.
// Il tipo «playback» la ignora, ma può fermare la musica di altre app: per questo è una scelta in Dati.
function suonoSempre() { try { return localStorage.getItem(CHIAVE_SUONO) === '1'; } catch { return false; } }
function preparaAudio() {
  try {
    if (navigator.audioSession) navigator.audioSession.type = suonoSempre() ? 'playback' : 'ambient';
    audio ??= new AudioContext();
    return audio.resume().catch(() => {});
  } catch { return Promise.resolve(); /* senza suono */ }
}
async function suona() {
  if (!audio) return;
  if (audio.state !== 'running') await Promise.race([audio.resume().catch(() => {}), new Promise((ok) => setTimeout(ok, 500))]);
  if (audio.state !== 'running') return;
  for (const [ritardo, nota] of [[0, 880], [0.3, 880], [0.6, 1320]]) {
    const o = audio.createOscillator(); const g = audio.createGain(); const t = audio.currentTime + ritardo;
    o.frequency.value = nota;
    g.gain.setValueAtTime(0.6, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.26);
  }
}
async function tieniAcceso() {
  if (blocco && !blocco.released) return;
  try { blocco = await navigator.wakeLock?.request('screen'); } catch { /* non disponibile */ }
}

// ---------- Progressi ----------
function grafico(punti, unita, nome) {
  const L = 340; const A = 170; const m = { s: 38, d: 14, a: 14, b: 26 };
  const v = punti.map((p) => p.valore); const t = punti.map((p) => +new Date(p.data));
  const ampiezza = Math.max(Math.max(...v) - Math.min(...v), Math.max(...v) * 0.1);
  const passo = [1, 2, 5, 10, 20, 50, 100, 200].find((p) => ampiezza / p <= 4) ?? 500;
  const min = Math.floor((Math.min(...v) - passo / 4) / passo) * passo;
  const max = Math.ceil((Math.max(...v) + passo / 4) / passo) * passo;
  const x = (d) => (t.length === 1 ? (L + m.s - m.d) / 2 : m.s + ((+new Date(d) - t[0]) / (t.at(-1) - t[0])) * (L - m.s - m.d - 8) + 4);
  const y = (n) => A - m.b - ((n - min) / (max - min)) * (A - m.a - m.b);
  const tacche = []; for (let n = min; n <= max; n += passo) tacche.push(n);
  return `<svg viewBox="0 0 ${L} ${A}" role="img" aria-label="${sicuro(nome)}: da ${intero(v[0])} a ${intero(v.at(-1))}${unita}">
    ${tacche.map((n) => `<line class="griglia" x1="${m.s}" x2="${L - m.d}" y1="${y(n)}" y2="${y(n)}"/><text x="${m.s - 6}" y="${y(n) + 4}" text-anchor="end">${intero(n)}</text>`).join('')}
    <path class="traccia" d="${punti.map((p, i) => `${i ? 'L' : 'M'}${x(p.data)} ${y(p.valore)}`).join('')}"/>
    ${punti.map((p) => `<circle class="punto ${p.fase === 1 ? 'tecnica' : ''}" cx="${x(p.data)}" cy="${y(p.valore)}" r="5"/>`).join('')}
    ${punti.map((p) => `<circle class="bersaglio" cx="${x(p.data)}" cy="${y(p.valore)}" r="16" data-lettura="${breve(p.data)}: ${intero(p.valore)}${unita}"/>`).join('')}
    <text x="${m.s}" y="${A - 6}">${breve(punti[0].data)}</text>
    ${punti.length > 1 ? `<text x="${L - m.d}" y="${A - 6}" text-anchor="end">${breve(punti.at(-1).data)}</text>` : ''}
  </svg><p class="lettura" aria-live="polite"></p>
  <details><summary>Vedi i valori</summary><table><tr><th>Data</th><th>${unita ? 'kg' : 'Indice'}</th></tr>
  ${[...punti].reverse().map((p) => `<tr><td>${breve(p.data)}</td><td>${intero(p.valore)}</td></tr>`).join('')}</table></details>`;
}

function vistaProgressi() {
  const indice = c.indiceForza(sedute, scheda);
  const ultimo = indice.at(-1);
  const variazione = ultimo ? Math.round(ultimo.valore - 100) : 0;
  const cartaIndice = ultimo
    ? `<div class="grande">${intero(ultimo.valore)}</div><p>${variazione === 0 ? 'Come' : `${variazione > 0 ? '+' : '−'}${Math.abs(variazione)}% rispetto`} alla prima seduta di forza.</p>${grafico(indice, '', 'Indice di forza')}`
    : `<p>Parte dalla prima seduta di fase 2, quando i pesi sono assestati. Quella seduta vale 100.</p>`;
  const esercizi = scheda.esercizi.filter((e) => e.carico).map((e) => {
    const p = c.storicoEsercizio(sedute, e.id);
    if (!p.length) return '';
    const ultima = c.ultimaVolta(sedute, e.id).serie[e.id];
    return `<div class="carta"><h2>${sicuro(e.nome)}</h2>${e.muscoli ? `<p class="muscoli">${sicuro(e.muscoli)}</p>` : ''}
      <p>Ultimo peso ${kg(ultima.at(-1).peso)} kg, massimale stimato <span class="forte">${intero(p.at(-1).valore)} kg</span></p>
      ${grafico(p, ' kg', e.nome)}</div>`;
  }).join('');
  return `<h1>Progressi</h1>
    <div class="carta"><h2>Indice di forza</h2>${cartaIndice}</div>
    ${esercizi || '<p>I grafici compaiono dopo la prima seduta conclusa.</p>'}
    <p class="tenue">Massimale stimato con la formula di Epley, ripetizioni di riserva comprese. Punti vuoti: fase di tecnica, stima meno affidabile. Il confronto vale solo sulla stessa macchina.</p>`;
}

// ---------- Riepilogo di fine seduta ----------
function vistaRiepilogo() {
  const s = sedute.find((x) => x.inizio === conclusa);
  if (!s) { pagina = 'oggi'; return vistaOggi(); }
  const r = c.riepilogo(s, sedute, scheda);
  const { settimane } = c.settimaneDiFila(sedute, adesso());
  const riga = (x) => (x.tipo === 'peso'
    ? `${kg(x.peso)} kg, prima il massimo era ${kg(x.prima)} kg`
    : `${x.reps} ripetizioni con ${kg(x.peso)} kg, prima ${x.prima}`);
  return `<header class="copertina">
      <div>${dataConCalendario(s.inizio)}<h1>Seduta conclusa</h1>
        <p>${r.minuti} ${r.minuti === 1 ? 'minuto' : 'minuti'} dalla prima serie${settimane > 1 ? `, ${settimane} settimane di fila` : ''}</p></div>
      ${anello(Math.min(r.fatte, r.previste), r.previste)}
    </header>
    <div class="carta"><h2>Record di oggi</h2>
      ${r.record.length ? r.record.map((x) => `<p><span class="forte">${sicuro(nomeDi(x.id))}</span><br>${riga(x)}</p>`).join('') : '<p>Nessun record oggi. Conta esserci stato.</p>'}
      ${r.nonFatti.length ? `<p class="tenue">Non fatti: ${r.nonFatti.map((id) => sicuro(nomeDi(id))).join(', ')}.</p>` : ''}</div>
    ${calendario()}
    <div class="carta"><h2>Backup</h2><p>${testoBackup()}</p>
      <button class="primario" data-esporta>Esporta backup</button></div>
    <button class="secondario" data-vai="progressi">Vedi i progressi</button>`;
}

// ---------- Dati ----------
function testoBackup() {
  const { nuove, daEsportare, ultimo } = statoBackup();
  const quando = ultimo ? `Ultima esportazione: ${breve(ultimo)}. ` : '';
  if (nuove) return `<span class="forte">${nuove} ${nuove === 1 ? 'seduta' : 'sedute'} da esportare.</span> ${quando}`;
  if (daEsportare) return `<span class="forte">I dati sono cambiati dopo l'ultima esportazione.</span> ${quando}`;
  return quando || 'Nessuna seduta conclusa.';
}

function apriCorrezione(inizio) {
  const s = sedute.find((x) => x.inizio === inizio);
  const testo = (n) => (n === null ? null : String(n).replace('.', ','));
  correzione = { inizio, errore: '', righe: Object.fromEntries(Object.entries(s.serie).filter(([, l]) => l.length)
    .map(([id, l]) => [id, l.map((x) => ({ ...x, peso: testo(x.peso), reps: testo(x.reps), rir: testo(x.rir) }))])) };
}
function vistaCorrezione() {
  const casella = (id, i, campo, etichetta, x, tastiera) => `<label>${etichetta}<input data-cor="${id}" data-i="${i}" data-dato="${campo}" inputmode="${tastiera}" autocomplete="off" value="${sicuro(x[campo])}"></label>`;
  const riga = (id, x, i) => `<div class="correggi">
      ${x.peso === null ? '' : casella(id, i, 'peso', 'Peso (kg)', x, 'decimal')}${casella(id, i, 'reps', 'Ripetizioni', x, 'numeric')}
      ${x.rir === null ? '' : `<label>RIR<select data-cor="${id}" data-i="${i}" data-dato="rir">${[0, 1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${String(n) === x.rir ? 'selected' : ''}>${n === 5 ? '5+' : n}</option>`).join('')}</select></label>`}
      <button class="pericolo" data-togli-riga="${i}" data-id="${id}" aria-label="Togli la serie ${i + 1} di ${sicuro(nomeDi(id))}">✕</button></div>`;
  return `<h1>Correggi la seduta</h1><p>${giorno(correzione.inizio)}</p>
    ${Object.entries(correzione.righe).map(([id, l]) => `<div class="carta"><h2>${sicuro(nomeDi(id))}</h2>
      ${l.map((x, i) => riga(id, x, i)).join('') || '<p class="tenue">Nessuna serie: salvando, l\'esercizio esce dalla seduta.</p>'}
      ${l.length ? `<button class="secondario" data-aggiungi-riga="${id}">Aggiungi una serie</button>` : ''}</div>`).join('')}
    <div class="errore" role="alert">${sicuro(correzione.errore)}</div>
    <button class="primario" data-salva-correzione>Salva le correzioni</button>
    <button class="secondario" data-annulla-correzione>Annulla</button>`;
}
function salvaCorrezione() {
  const prima = sedute;
  try {
    const nuova = c.correggiSeduta(sedute.find((s) => s.inizio === correzione.inizio), correzione.righe, nomeDi);
    sedute = sedute.map((s) => (s.inizio === nuova.inizio ? nuova : s));
    if (!salva()) { sedute = prima; correzione.errore = 'Non riesco a salvare: le correzioni sono ancora qui, riprova.'; return; }
    correzione = null;
    segnaModificato();
    for (const id of Object.keys(bozze)) if (!serieDi(id).length) delete bozze[id]; // il peso proposto si ricalcola
  } catch (e) { correzione.errore = e.message; }
}

function vistaDati() {
  if (correzione) return vistaCorrezione();
  const fatte = sedute.filter((s) => s.fine);
  return `<h1>Dati</h1>
    <div class="carta"><h2>Backup</h2>
      <p>${testoBackup()}</p>
      <p>Scegli «Salva su File», poi iCloud Drive, cartella Palestra. L'app non può controllare dove finisce il file. Se la togli dalla schermata Home, i dati si cancellano.</p>
      <button class="primario" data-esporta>Esporta backup</button>
      <button class="secondario" data-importa>Importa backup</button>
      <input type="file" id="file" accept=".json,application/json" hidden aria-label="File di backup">
    </div>
    <div class="carta"><h2>Suono di fine recupero</h2>
      <p>In modalità silenziosa l'iPhone lo spegne.</p>
      <label class="scelta"><input type="checkbox" id="suono-sempre" ${suonoSempre() ? 'checked' : ''}> Suona anche in silenzioso (può fermare la musica)</label>
      <button class="secondario" data-prova-suono>Prova il suono</button>
    </div>
    <div class="carta"><h2>Sedute</h2>
      ${[...fatte].reverse().map((s) => `<details class="seduta"><summary>${breve(s.inizio)}, fase ${s.fase}</summary>
        ${Object.entries(s.serie).filter(([, l]) => l.length).map(([id, l]) => `<p><span class="forte">${sicuro(nomeDi(id))}</span><br>${l.map((x) => unaSerie(esercizio(id), x)).join(' | ')}${s.note?.[id] ? `<br>Nota: ${sicuro(s.note[id])}` : ''}</p>`).join('')}
        <button class="secondario" data-correggi="${s.inizio}">Correggi questa seduta</button>
        <button class="pericolo" data-elimina="${s.inizio}">Elimina questa seduta</button></details>`).join('') || '<p>Ancora nessuna.</p>'}
    </div>
    <div class="carta"><h2>Versione dell'app</h2><p>${VERSIONE}</p>
      <button class="secondario" data-aggiorna>Cerca aggiornamenti</button><p id="esito-versione" role="status"></p></div>
    <p class="tenue">I dati restano su questo telefono: l'app non li invia a nessuno.</p>`;
}

// ---------- Aggiornamento ----------
// sw.js scarica la versione nuova da parte, tutta o niente. Qui si decide quando passarci: mai con qualcosa a metà.
let registrazione = null;
let sostituita = false; // la versione nuova è attiva, ma la pagina è ancora la vecchia
let richiesto = false;  // l'aggiornamento è stato chiesto con il pulsante
const daNonPerdere = () => Boolean(inCorso() || correzione || nonSalvato);
const aMeta = () => Boolean(daNonPerdere() || aperto || calendarioAperto || pagina === 'riepilogo' || saltati.size
  || Object.keys(bozze).length || Object.keys(scelte).length);
/** Passa alla versione nuova, se c'è e se si può. Il controllo si rifà subito prima di ricaricare. */
function passaAllaNuova() {
  if (richiesto ? daNonPerdere() : aMeta()) return false;
  if (sostituita) location.reload();
  else if (registrazione?.waiting) registrazione.waiting.postMessage('attiva');
  else return false;
  return true;
}
const scaricata = async (sw) => { while (sw.state === 'installing') await new Promise((ok) => sw.addEventListener('statechange', ok, { once: true })); return sw.state !== 'redundant'; };
async function cercaAggiornamento(chiesto) {
  const esito = (t) => { const p = document.getElementById('esito-versione'); if (chiesto && p) p.textContent = t; };
  richiesto = chiesto;
  if (!registrazione) return esito('Non riesco a controllare: chiudi e riapri l\'app.');
  try { await registrazione.update(); } catch { return esito('Non riesco a controllare: serve la rete.'); }
  const nuova = registrazione.installing;
  if (nuova) {
    esito('Scarico la versione nuova…');
    if (!await scaricata(nuova)) return esito('La versione nuova non è ancora completa: riprova tra qualche minuto.');
  }
  if (!registrazione.waiting && !sostituita) return esito('Hai già l\'ultima versione.');
  if (!passaAllaNuova()) esito(nonSalvato ? 'C\'è una versione nuova, ma prima esporta un backup: gli ultimi dati non sono salvati.' : 'C\'è una versione nuova: si installa dopo aver concluso la seduta.');
  return undefined;
}
async function avviaAggiornamenti() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('controllerchange', () => { sostituita = true; passaAllaNuova(); });
  try { registrazione = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }); } catch { return; }
  cercaAggiornamento(false);
}

async function esporta() {
  const momento = adesso();
  const file = new File([JSON.stringify(pacchetto(), null, 2)], `${momento.slice(2, 10).replaceAll('-', '')}-palestra-backup.json`, { type: 'application/json' });
  try {
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
    else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file); a.download = file.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
    localStorage.setItem(CHIAVE_BACKUP, momento);
    localStorage.removeItem(CHIAVE_MODIFICATO);
  } catch (e) {
    if (e.name !== 'AbortError') avviso = `Backup non riuscito: ${e.message}`;
  }
  disegna();
}

async function importa(file) {
  try {
    const dati = JSON.parse(await file.text());
    const nuove = c.validaBackup(dati);
    const nuoveMacchine = c.validaMacchine(dati);
    const nuoveRegolazioni = c.validaRegolazioni(dati);
    if (sedute.length && !confirm(`Sostituire le ${sedute.length} sedute presenti con le ${nuove.length} del backup?`)) return;
    macchine = nuoveMacchine ?? macchine; // i backup vecchi non hanno pesi e regolazioni: restano quelli presenti
    regolazioni = nuoveRegolazioni ?? regolazioni;
    sedute = nuove; correzione = null; bozze = {}; scelte = {}; saltati.clear(); aperto = null;
    segnaModificato();
    if (salva()) alert(`Importate ${nuove.length} sedute.`);
  } catch (e) {
    alert(e instanceof SyntaxError ? 'Il file non è un backup leggibile.' : e.message);
  }
  disegna();
}

// ---------- Pagina ed eventi ----------
function disegna() {
  if (pagina === 'oggi' && aperto === null && inCorso()) aperto = prossimo();
  vista.innerHTML = (avviso ? `<div class="carta errore" role="alert">${avviso}</div>` : '')
    + { oggi: vistaOggi, progressi: vistaProgressi, dati: vistaDati, riepilogo: vistaRiepilogo }[pagina]();
  if (calendarioAperto) document.getElementById('calendario')?.showModal?.();
  document.querySelectorAll('nav button').forEach((b) => {
    if (b.dataset.vai === pagina) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
}

function apriCalendario(aperto) { calendarioAperto = aperto; meseScelto = 0; disegna(); }

document.addEventListener('click', (ev) => {
  if (ev.target.id === 'calendario') { apriCalendario(false); return; } // tocco fuori dalla finestra
  const b = ev.target.closest('button, [data-lettura]');
  if (!b) return;
  const d = b.dataset;
  const riquadro = b.closest('[data-es]');
  const e = riquadro && esercizio(riquadro.dataset.es);
  if ('calendario' in d) apriCalendario(!calendarioAperto);
  else if (d.mese) { meseScelto = Math.min(0, meseScelto + Number(d.mese)); disegna(); }
  else if (d.vai) { pagina = d.vai; disegna(); scrollTo(0, 0); }
  else if ('apri' in d) { aperto = aperto === e.id ? '' : e.id; saltati.delete(e.id); disegna(); if (aperto) mostraAperto(); }
  else if (d.passo) {
    const ora = c.leggiNumero(bozza(e)[d.campo]) ?? 0;
    const [passo, pesi] = d.campo === 'peso' ? [e.passo, pesiDi(e)] : [1, null];
    const valore = c.tacca(ora, Number(d.passo), passo, pesi) ?? (ora || (pesi?.[0] ?? passo));
    const input = riquadro.querySelector(`input[data-campo=${d.campo}]`);
    input.value = bozza(e)[d.campo] = String(valore).replace('.', ',');
  } else if (d.rir) {
    bozza(e).rir = Number(d.rir);
    riquadro.querySelectorAll('[data-rir]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    riquadro.querySelector('.errore').textContent = '';
    const poi = riquadro.querySelector('.poi');
    if (poi) poi.textContent = testoPoi(e); // vicino al cedimento il recupero si allunga
  } else if ('registra' in d) registra(e, riquadro);
  else if ('salvaPesi' in d) salvaPesi(e, riquadro);
  else if (d.saltaOra) { saltati.add(d.saltaOra); dopoSalto(); }
  else if (d.correggi) { apriCorrezione(d.correggi); disegna(); scrollTo(0, 0); }
  else if (d.togliRiga) { correzione.righe[d.id].splice(Number(d.togliRiga), 1); disegna(); }
  else if (d.aggiungiRiga) { const l = correzione.righe[d.aggiungiRiga]; const { ora, ...copia } = l.at(-1); l.push(copia); disegna(); }
  else if ('salvaCorrezione' in d) { salvaCorrezione(); disegna(); if (!correzione) scrollTo(0, 0); }
  else if ('annullaCorrezione' in d) { correzione = null; disegna(); scrollTo(0, 0); }
  else if ('salta' in d) { saltati.add(e.id); dopoSalto(); }
  else if (d.cambia) { scelte[c.gruppo(e)] = d.cambia; saltati.delete(e.id); aperto = d.cambia; disegna(); mostraAperto(); }
  else if (d.togli) {
    // La serie torna nei campi, ma l'originale resta salvata finché non si conferma.
    const s = serieDi(e.id)[Number(d.togli)];
    bozze[e.id] = { peso: s.peso === null ? '' : String(s.peso).replace('.', ','), reps: String(s.reps), rir: s.rir, indice: Number(d.togli) };
    disegna();
  } else if ('annullaSerie' in d) { delete bozze[e.id]; disegna();
  } else if ('eliminaSerie' in d) {
    if (confirm('Eliminare questa serie?')) { serieDi(e.id).splice(bozza(e).indice, 1); fineCorrezioneSerie(e); }
  } else if ('concludi' in d) concludi();
  else if (d.timer) { if (d.timer === '0') fermaTimer(); else avviaTimer(Math.max(0, (fineTimer - Date.now()) / 1000) + Number(d.timer)); }
  else if ('provaSuono' in d) preparaAudio().then(suona);
  else if ('aggiorna' in d) cercaAggiornamento(true);
  else if ('esporta' in d) esporta();
  else if ('importa' in d) document.getElementById('file').click();
  else if (d.elimina && confirm('Eliminare questa seduta? Non si può annullare.')) { sedute = sedute.filter((s) => s.inizio !== d.elimina); segnaModificato(); salva(); disegna(); }
  else if (d.lettura) b.closest('.carta').querySelector('.lettura').textContent = d.lettura;
});
document.addEventListener('cancel', (ev) => { if (ev.target.id === 'calendario') { ev.preventDefault(); apriCalendario(false); } }, true); // tasto Esc
document.addEventListener('pointerover', (ev) => {
  const d = ev.target.dataset?.lettura;
  if (d) ev.target.closest('.carta').querySelector('.lettura').textContent = d;
});
document.addEventListener('input', (ev) => {
  const { cor, i, dato } = ev.target.dataset;
  if (cor && correzione) correzione.righe[cor][Number(i)][dato] = ev.target.value;
  const es = ev.target.closest('[data-es]');
  if (es && ev.target.dataset.testo) salvaTesto(esercizio(es.dataset.es), ev.target.dataset.testo, ev.target.value);
  if (es && ev.target.dataset.campo) bozza(esercizio(es.dataset.es))[ev.target.dataset.campo] = ev.target.value;
});
document.addEventListener('change', (ev) => {
  if (ev.target.id === 'file' && ev.target.files[0]) importa(ev.target.files[0]);
  if (ev.target.id === 'suono-sempre') try { localStorage.setItem(CHIAVE_SUONO, ev.target.checked ? '1' : '0'); } catch { /* memoria non disponibile */ }
});
document.addEventListener('visibilitychange', () => {
  if (!scheda || document.visibilityState !== 'visible') return;
  cercaAggiornamento(false);
  if (inCorso()) { tieniAcceso(); aggiornaOrologio(); }
  else if (pagina === 'oggi' && !aperto) disegna(); // la data può essere cambiata
});

try {
  scheda = await (await fetch('scheda.json')).json();
  carica();
  disegna();
  avviaAggiornamenti();
  setInterval(aggiornaOrologio, 15000);
} catch (e) {
  vista.innerHTML = `<h1>Non riesco ad aprire la scheda</h1><p>Controlla la connessione e riapri l'app.</p><p class="tenue">${sicuro(e.message)}</p>`;
}
