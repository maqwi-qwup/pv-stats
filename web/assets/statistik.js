// Seite 5: vordefinierte Statistiken je Jahr (Definitionen in inc/statistiken.php)
'use strict';

const el = (id) => document.getElementById(id);
let monat = Math.min(12, Math.max(0, parseInt(RCT.param('monat'), 10) || 0)); // 0 = alle Monate
const navDatum = RCT.param('datum') || RCT.iso(RCT.gestern());
let anfrage = 0;

el('monat').innerHTML = '<option value="0">Alle Monate</option>' +
  RCT.MONATE.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const datumKurz = (s) => RCT.fDatumVoll.format(RCT.parse(s)).replace(/^\S+\s/, ''); // ohne Wochentag
const tagLink = (s) => `<a href="tag.html?datum=${s}">${datumKurz(s)}</a>`;
const balken = (prozent) => {
  const p = Math.max(0, Math.min(100, prozent));
  return `<div class="balken" title="${RCT.zahl(prozent, 1)} %"><span style="width:${p.toFixed(1)}%"></span></div>`;
};

// Darstellung einer Zelle je nach Art der Statistik
const ZELLEN = {
  zaehlen: (w) => {
    const p = (100 * w.treffer) / w.tage;
    return `<div class="anzahl"><b>${w.treffer}</b> <small>von ${w.tage}</small></div>
      ${balken(p)}<small class="anteil">${RCT.zahl(p, 0)} %</small>`;
  },
  quote: (w) => (w.wert === null ? '–' : `
      <div class="anzahl"><b>${RCT.zahl(w.wert, 1)} %</b></div>
      ${balken(w.wert)}<small class="anteil">${w.tage} Tage</small>`),
  durchschnitt: (w, s) => (w.wert === null ? '–' : `
      <div class="anzahl"><b>${RCT.zahl(w.wert, 1)}</b> <small>${esc(s.einheit)}</small></div>
      <small class="anteil">Ø aus ${w.tage} Tagen</small>`),
  rekord: (w, s) => (w.wert === null ? '–' : `
      <div class="anzahl"><b>${RCT.zahl(w.wert, 1)}</b> <small>${esc(s.einheit)}</small></div>
      <small class="anteil">${tagLink(w.datum)}</small>`),
  serie: (w) => (!w.laenge ? '<div class="anzahl"><b>0</b> <small>Tage</small></div><small class="anteil">keine</small>' : `
      <div class="anzahl"><b>${w.laenge}</b> <small>${w.laenge === 1 ? 'Tag' : 'Tage'}</small></div>
      <small class="anteil">${w.laenge === 1 ? tagLink(w.von) : `${tagLink(w.von)} – ${tagLink(w.bis)}`}</small>`),
};

function zelle(w, s) {
  if (!w || !w.tage) return '<td class="leer">–</td>';
  const darstellung = ZELLEN[s.art] || (() => '?');
  return `<td>${darstellung(w, s)}</td>`;
}

function zeigen(daten) {
  const jahre = daten.jahre.map(String);
  if (!jahre.length) { el('tabelle').innerHTML = ''; return; }
  let gruppe = null;
  const zeilen = daten.statistiken.map((s) => {
    let kopf = '';
    if (s.gruppe && s.gruppe !== gruppe) {
      gruppe = s.gruppe;
      kopf = `<tr class="gruppe"><th colspan="${jahre.length + 2}">${esc(gruppe)}</th></tr>`;
    }
    return `${kopf}
      <tr>
        <th><div>${esc(s.titel)}</div>${s.beschreibung ? `<small>${esc(s.beschreibung)}</small>` : ''}</th>
        ${jahre.map((j) => zelle(s.jahre[j], s)).join('')}
        ${zelle(s.gesamt, s)}
      </tr>`;
  }).join('');

  el('tabelle').innerHTML = `
    <table class="statistik">
      <thead><tr><th>Statistik</th>${jahre.map((j) => `<th>${j}</th>`).join('')}<th>Gesamt</th></tr></thead>
      <tbody>${zeilen}</tbody>
    </table>`;
}

async function laden() {
  const nr = ++anfrage;
  el('monat').value = String(monat);
  el('titel').textContent = `Statistik · ${monat ? RCT.MONATE[monat - 1] : 'alle Monate'}`;
  RCT.navDatum(navDatum);
  RCT.setzeParams({ monat });
  try {
    const daten = await RCT.json(`api/statistik.php?monat=${monat}`);
    if (nr !== anfrage) return;
    zeigen(daten);
    RCT.meldung(daten.jahre.length ? '' : 'Für diese Auswahl sind keine Daten gespeichert.');
  } catch (e) {
    if (nr !== anfrage) return;
    RCT.meldung(`Fehler beim Laden: ${e.message}`);
  }
}

function blaettern(n) {
  monat = (monat + n + 13) % 13; // 0 (alle) → 1 … 12 → 0
  laden();
}

el('monat').addEventListener('change', (e) => { monat = +e.target.value; laden(); });
el('zurueck').addEventListener('click', () => blaettern(-1));
el('vor').addEventListener('click', () => blaettern(1));
RCT.pfeiltasten(() => blaettern(-1), () => blaettern(1));

laden();
