// Live-Seite: fragt api/live.php alle 5 oder 10 Sekunden ab und zeichnet die Stromflüsse.
(() => {
  'use strict';

  const API = 'api/live.php';
  const SCHWELLE = 20;       // W: darunter gilt eine Leitung als stromlos
  const VOLL = 5000;         // W: ab hier schnellste Animation / dickste Linie
  const $ = (id) => document.getElementById(id);

  let takt = 5;
  try { takt = Number(localStorage.getItem('rct_live_takt')) || 5; } catch (e) { /* egal */ }
  let timer = null;
  let laeuft = false;

  const zahl = (v, stellen) =>
    v.toLocaleString('de-DE', { minimumFractionDigits: stellen, maximumFractionDigits: stellen });
  const fmtW = (w) => {
    if (w == null || Number.isNaN(w)) return '–';
    return Math.abs(w) >= 1000 ? `${zahl(w / 1000, 2)} kW` : `${zahl(Math.round(w), 0)} W`;
  };
  const kurz = (w) => (w == null ? '–' : zahl(w / 1000, 2));
  const fmtKWh = (v) => (v == null ? '–' : `${zahl(v, 1)} kWh`);
  const fmtProz = (v) => (v == null ? '–' : `${zahl(v, 0)} %`);

  // Fluss auf einer Leitung: watt > 0 = in Zeichenrichtung des Pfades
  function setzeFluss(id, watt) {
    const el = $(id);
    const wert = $(`${id}-wert`);
    const a = Math.abs(watt ?? 0);
    if (watt == null || a < SCHWELLE) {
      el.classList.remove('aktiv');
      wert.textContent = '';
      return;
    }
    const anteil = Math.min(1, a / VOLL);
    el.classList.add('aktiv');
    el.style.animationDuration = `${(2.4 - 1.9 * anteil).toFixed(2)}s`;
    el.style.animationDirection = watt > 0 ? 'normal' : 'reverse';
    el.style.strokeWidth = (4 + 5 * anteil).toFixed(1);
    wert.textContent = fmtW(a);
  }

  // Batterie: > 0 = laden. Die Richtung ergibt sich aus der Leistungsbilanz des
  // Wechselrichters (PV minus AC-Ausgang fließt in die Batterie); nur wenn die
  // Bilanz zu klein ist, gilt das Vorzeichen des Messwerts (negativ = laden).
  function batterieLaden(d) {
    if (d.batterie == null) return null;
    const bilanz = (d.pv ?? 0) - (d.ac ?? 0);
    const laden = Math.abs(bilanz) > 150 ? bilanz > 0 : d.batterie < 0;
    return laden ? Math.abs(d.batterie) : -Math.abs(d.batterie);
  }

  function zeichne(d) {
    const laden = batterieLaden(d);

    setzeFluss('f-pv', d.pv);        // PV -> Wechselrichter
    setzeFluss('f-bat', laden);      // Wechselrichter -> Batterie (> 0 = laden)
    setzeFluss('f-netz', d.netz);    // Netz -> Wechselrichter (> 0 = Bezug)
    setzeFluss('f-haus', d.haus);    // Wechselrichter -> Haus

    $('w-pv').textContent = fmtW(d.pv);
    $('w-pv-ab').textContent =
      d.pv_a == null ? '' : `A ${kurz(d.pv_a)} · B ${kurz(d.pv_b)} kW`;
    $('w-wr').textContent = fmtW(d.ac == null ? null : Math.abs(d.ac));
    $('w-wr-art').textContent =
      d.ac == null || Math.abs(d.ac) < SCHWELLE ? '' : d.ac > 0 ? 'AC-Ausgang' : 'AC-Aufnahme';
    $('w-haus').textContent = fmtW(d.haus);

    $('w-soc').textContent = fmtProz(d.soc);
    $('w-bat').textContent =
      laden == null || Math.abs(laden) < SCHWELLE ? 'Ruhe'
        : `${laden > 0 ? 'lädt' : 'entlädt'} ${fmtW(Math.abs(laden))}`;
    const soc = Math.max(0, Math.min(100, d.soc ?? 0));
    const h = (36 * soc) / 100;
    const fuell = $('bat-fuell');
    fuell.setAttribute('height', h.toFixed(1));
    fuell.setAttribute('y', (18 - h).toFixed(1));

    $('w-netz').textContent = fmtW(d.netz == null ? null : Math.abs(d.netz));
    $('w-netz-art').textContent =
      d.netz == null || Math.abs(d.netz) < SCHWELLE ? '' : d.netz > 0 ? 'Bezug' : 'Einspeisung';

    // Autarkie jetzt: Anteil des Hausverbrauchs, der nicht aus dem Netz kommt
    if (d.haus > SCHWELLE && d.netz != null) {
      const aut = Math.max(0, Math.min(100, (1 - Math.max(0, d.netz) / d.haus) * 100));
      $('w-autarkie').textContent = `autark ${zahl(aut, 0)} %`;
    } else {
      $('w-autarkie').textContent = '';
    }

    const t = d.heute;
    $('h-pv').textContent = fmtKWh(t?.pv);
    $('h-haus').textContent = fmtKWh(t?.haus);
    $('h-einspeisung').textContent = fmtKWh(t?.einspeisung);
    $('h-bezug').textContent = fmtKWh(t?.bezug);
    $('h-autarkie').textContent =
      t && t.haus > 0 && t.bezug != null
        ? fmtProz(Math.max(0, (1 - t.bezug / t.haus) * 100)) : '–';

    const stand = d.stand ? new Date(d.stand) : new Date();
    const uhr = stand.toLocaleTimeString('de-DE');
    const status = $('status');
    if (d.quelle === 'datenbank') {
      status.className = 'live-status warnung';
      status.textContent = `Wechselrichter nicht erreichbar – letzter gespeicherter Wert von ${
        stand.toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}`;
      status.title = d.hinweis || '';
    } else {
      status.className = 'live-status';
      status.textContent = `Stand ${uhr}`;
      status.title = '';
    }
  }

  async function abfragen() {
    if (laeuft) return;
    laeuft = true;
    const ctrl = new AbortController();
    const abbruch = setTimeout(() => ctrl.abort(), 9000);
    try {
      const r = await fetch(API, { cache: 'no-store', signal: ctrl.signal });
      const d = await r.json();
      if (!r.ok || d.fehler) throw new Error(d.fehler || `HTTP ${r.status}`);
      zeichne(d);
    } catch (e) {
      const status = $('status');
      status.className = 'live-status fehler';
      status.textContent = `Fehler: ${e.name === 'AbortError' ? 'Zeitüberschreitung' : e.message}`;
    } finally {
      clearTimeout(abbruch);
      laeuft = false;
      planen();
    }
  }

  function planen() {
    clearTimeout(timer);
    if (document.visibilityState === 'visible') timer = setTimeout(abfragen, takt * 1000);
  }

  function taktSetzen(neu) {
    takt = neu;
    try { localStorage.setItem('rct_live_takt', String(neu)); } catch (e) { /* egal */ }
    document.querySelectorAll('.live-takt button').forEach((b) =>
      b.classList.toggle('aktiv', Number(b.dataset.takt) === neu));
    planen();
  }

  document.querySelectorAll('.live-takt button').forEach((b) =>
    b.addEventListener('click', () => taktSetzen(Number(b.dataset.takt))));

  // Im Hintergrund-Tab nicht abfragen (schont den Wechselrichter)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') abfragen();
    else clearTimeout(timer);
  });

  taktSetzen(takt === 10 ? 10 : 5);
  abfragen();
})();
