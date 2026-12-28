// Gemeinsame Hilfen für alle Seiten.
'use strict';

const RCT = (() => {
  const pad = (n) => String(n).padStart(2, '0');

  // Datumswerte immer auf 12 Uhr legen, damit die Zeitumstellung
  // beim Addieren von Tagen nichts verschiebt.
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3], 12) : null;
  };
  const plusTage = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
  const plusMonate = (d, n) => {
    const letzter = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
    return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), letzter), 12);
  };
  const plusJahre = (d, n) => plusMonate(d, 12 * n);
  const gestern = () => plusTage(new Date(), -1);

  // ISO-Kalenderwoche
  const kw = (d) => {
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const wt = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - wt);
    const jahrStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    return Math.ceil(((t - jahrStart) / 86400000 + 1) / 7);
  };

  const fmt = (opt) => new Intl.DateTimeFormat('de-DE', opt);
  const fDatumLang = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const fDatumKurz = fmt({ weekday: 'short', day: '2-digit', month: '2-digit' });
  const fDatumVoll = fmt({ weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
  const fMonatJahr = fmt({ month: 'long', year: 'numeric' });
  const fMonatKurz = fmt({ month: 'short' });

  const zahl = (v, stellen = 1) =>
    v === null || v === undefined || Number.isNaN(v)
      ? '–'
      : v.toLocaleString('de-DE', { minimumFractionDigits: stellen, maximumFractionDigits: stellen });

  const param = (name) => new URLSearchParams(location.search).get(name);
  const setzeParams = (obj) => {
    const p = new URLSearchParams(location.search);
    Object.entries(obj).forEach(([k, v]) => p.set(k, v));
    history.replaceState(null, '', `${location.pathname}?${p}`);
  };

  async function json(url) {
    const r = await fetch(url, { cache: 'no-store' });
    let daten;
    try {
      daten = await r.json();
    } catch (e) {
      throw new Error(`Antwort von ${url} ist kein JSON (HTTP ${r.status}). PHP-Fehler im Apache-Log prüfen.`);
    }
    if (!r.ok || daten.fehler) throw new Error(daten.fehler || `HTTP ${r.status}`);
    return daten;
  }

  function meldung(text) {
    const el = document.getElementById('meldung');
    el.textContent = text || '';
    el.classList.toggle('sichtbar', !!text);
  }

  // Links zwischen den Seiten tragen das gewählte Datum mit.
  function navDatum(datumIso) {
    document.querySelectorAll('nav.seiten a').forEach((a) => {
      const u = new URL(a.getAttribute('href'), location.href);
      u.searchParams.set('datum', datumIso);
      a.setAttribute('href', u.pathname.split('/').pop() + u.search);
    });
  }

  // Sichtbarkeit der Datenreihen im Browser merken (optional).
  function ausgeblendetLaden(seite) {
    try {
      const s = localStorage.getItem(`rct-aus-${seite}`);
      return s ? new Set(JSON.parse(s)) : null;
    } catch (e) {
      return null;
    }
  }
  function ausgeblendetSpeichern(seite, chart) {
    try {
      const aus = chart.data.datasets
        .filter((ds, i) => !chart.isDatasetVisible(i))
        .map((ds) => ds.rctKey);
      localStorage.setItem(`rct-aus-${seite}`, JSON.stringify(aus));
    } catch (e) { /* ohne Speicher weiterarbeiten */ }
  }

  // Farbe mit Transparenz (#rrggbb -> rgba)
  const transparent = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  };

  function chartGrundeinstellungen() {
    const css = getComputedStyle(document.documentElement);
    Chart.defaults.color = css.getPropertyValue('--muted').trim();
    Chart.defaults.borderColor = css.getPropertyValue('--grid').trim();
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    Chart.defaults.animation = false;
    Chart.defaults.maintainAspectRatio = false;
    Chart.defaults.plugins.legend.labels.usePointStyle = true;
    Chart.defaults.plugins.legend.labels.pointStyle = 'rectRounded';
  }

  // Pfeiltasten blättern, solange kein Eingabefeld den Fokus hat.
  function pfeiltasten(zurueck, vor) {
    document.addEventListener('keydown', (e) => {
      if (e.target.matches('input, select, textarea')) return;
      if (e.key === 'ArrowLeft') zurueck();
      if (e.key === 'ArrowRight') vor();
    });
  }

  // Felder der Tabelle energie_tag (kWh) mit Farben, für alle Seiten gleich.
  // "aus": beim ersten Aufruf ausgeblendet.
  const ENERGIE_FELDER = [
    { key: 'generation',       label: 'PV-Erzeugung',   farbe: '#e53935' },
    { key: 'consumption',      label: 'Verbrauch',      farbe: '#8a8f96' },
    { key: 'self_consumption', label: 'Eigenverbrauch', farbe: '#fb8c00' },
    { key: 'grid_provided',    label: 'Einspeisung',    farbe: '#1cb5b5' },
    { key: 'grid_consumed',    label: 'Netzbezug',      farbe: '#00796b' },
    { key: 'ac_production',    label: 'AC-Erzeugung',   farbe: '#f06292', aus: true },
    { key: 'external_energy',  label: 'Extern',         farbe: '#8e24aa', aus: true },
  ];

  const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli',
    'August', 'September', 'Oktober', 'November', 'Dezember'];

  // Farbe je Jahr. Gezählt wird vom neuesten Jahr rückwärts, damit das
  // aktuelle Jahr immer blau ist und das Vorjahr immer orange usw.
  const JAHR_FARBEN = ['#1565c0', '#ef6c00', '#2e7d32', '#8e24aa', '#6d4c41', '#c2185b', '#00838f', '#9e9d24'];
  const jahrFarbe = (i, n) => JAHR_FARBEN[(n - 1 - i) % JAHR_FARBEN.length];

  return {
    iso, parse, plusTage, plusMonate, plusJahre, gestern, kw, zahl,
    fDatumLang, fDatumKurz, fDatumVoll, fMonatJahr, fMonatKurz,
    param, setzeParams, json, meldung, navDatum,
    ausgeblendetLaden, ausgeblendetSpeichern, transparent,
    chartGrundeinstellungen, pfeiltasten,
    ENERGIE_FELDER, MONATE, jahrFarbe,
  };
})();
