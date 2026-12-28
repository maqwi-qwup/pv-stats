#!/usr/bin/env python3
"""
Füllt Lücken in `messwerte` mit den 5-Minuten-Werten aus dem internen Speicher
(Logger) des RCT-Wechselrichters.

- Für jedes 5-Minuten-Intervall, in dem `messwerte` noch keine einzige Zeile hat,
  wird eine Zeile mit dem Intervallbeginn als Zeitstempel angelegt. Vorhandene
  Zeilen werden nie verändert.
- Zeitstempel im Speicher: Ende des Intervalls in der Uhrzeit des Wechselrichters,
  und die läuft meist nicht in UTC. Den Versatz zu UTC bestimmt das Skript bei
  jedem Lauf aus den Minutenwerten des Sammlers (zu 5 Minuten gemittelt).
  Passt kein Versatz gut genug, bricht es ohne zu schreiben ab.
- Fester Versatz: RCT_LOG_VERSATZ in config.env (Sekunden; Log-Zeitstempel minus
  Intervallbeginn in UTC, z. B. 7500 = Uhr 2 h vor UTC + 5 min). Dann wird nur
  geprüft und bei Abweichung abgebrochen.
- Umrechnung: W -> kW, Batteriestand 0..1 -> %, Netz = Bezug - Einspeisung
  (negativ = Einspeisung), PV Gesamt = A + B.
- Während des Lesens setzt der Sammler aus; die Minuten dieser Pause füllt der
  nächste Lauf aus dem Speicher.

Der Sammler muss im Zeitraum schon mindestens zwei Stunden gelaufen sein.

Einmalig weiter zurück (dauert: 40 Tage etwa 26 Minuten):
  python3 sammler/rct_minuten_nachholen.py --tage 40 -v
Nur prüfen und anzeigen, nichts schreiben:
  python3 sammler/rct_minuten_nachholen.py --tage 2 --nur-anzeigen
"""
import argparse
import os
import socket
import statistics
import sys
import time
from datetime import datetime, timedelta, timezone

HIER = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HIER)
from rct_lesen import Parser, SammlerPause, lese_zeitreihe_mit_grund  # noqa: E402
from rct_sammler import CONFIG, SPALTEN, db_verbinden, lies_config, zeitzone  # noqa: E402

REIHEN = {
    "ea":         0x50B441C1,  # logger.minutes_ea_log_ts          PV A
    "eb":         0x1D49380A,  # logger.minutes_eb_log_ts          PV B
    "eac":        0x669D02FE,  # logger.minutes_eac_log_ts         AC
    "eload":      0xA7C708EB,  # logger.minutes_eload_log_ts       Haushalt
    "egrid_feed": 0xA60082A9,  # logger.minutes_egrid_feed_log_ts  Einspeisung (negativ)
    "egrid_load": 0x9247DB99,  # logger.minutes_egrid_load_log_ts  Netzbezug
    "ebat":       0xCBDAD315,  # logger.minutes_ebat_log_ts        Batterie
    "eext":       0x3906A1D0,  # logger.minutes_eext_log_ts        extern (S0)
    "soc":        0x5293B668,  # logger.minutes_soc_log_ts         Batteriestand 0..1
}
PFLICHT = ("ea", "eload", "egrid_feed", "egrid_load")
PFLICHT_BATTERIE = ("ebat", "soc")  # nur, wenn der Wechselrichter diese Reihen liefert
INTERVALL = 300
MIN_PAARE = 12         # so viele vergleichbare Intervalle braucht die Versatz-Prüfung
MAX_ABWEICHUNG = 0.15  # so gut muss ein automatisch bestimmter Versatz passen


def kw(w):
    return None if w is None else round(w / 1000.0, 4)


def zeile_aus(r):
    """messwerte-Zeile (kW, %) aus den Rohwerten eines Log-Zeitpunkts."""
    a, b = kw(r.get("ea")), kw(r.get("eb"))
    feed, load = r.get("egrid_feed"), r.get("egrid_load")
    return {
        "power_total":     None if a is None and b is None else round((a or 0) + (b or 0), 4),
        "ac_power_total":  kw(r.get("eac")),
        "power_solar_a":   a,
        "power_solar_b":   b,
        "consumption":     kw(r.get("eload")),
        "battery_power":   kw(r.get("ebat")),
        "grid_power":      None if feed is None or load is None else kw(abs(load) - abs(feed)),
        "external_power":  kw(r.get("eext")),
        "state_of_charge": None if r.get("soc") is None else round(r["soc"] * 100.0, 4),
    }


def pruefe_versatz(log, sammler, kandidaten):
    """Vergleicht Log-Zeilen mit Sammler-Mitteln für viele Versätze.
    Gibt {versatz: (mittlere relative Abweichung, Anzahl Intervalle)} zurück."""
    # Spalten ohne nennenswerte Werte (z. B. Batteriestand ohne Batterie) weglassen
    spalten = [s for s in ("consumption", "grid_power", "state_of_charge")
               if sum(1 for z in sammler.values() if abs(z.get(s) or 0) > 0.05) >= MIN_PAARE
               and sum(1 for z in log.values() if z[s] is not None) >= MIN_PAARE]
    if "consumption" not in spalten:
        return {}

    def fehler(v):
        summe, paare = 0.0, 0
        for s in spalten:
            abw = []
            for t, ref in sammler.items():
                z = log.get(t + v)
                if z is None or z[s] is None or ref.get(s) is None:
                    continue
                rv = ref[s]
                if abs(rv) > 0.05:
                    abw.append(abs(z[s] - rv) / abs(rv))
            if len(abw) < MIN_PAARE:
                return None
            summe += statistics.median(abw)
            paare = max(paare, len(abw))
        return summe / len(spalten), paare

    return {v: f for v in kandidaten if (f := fehler(v)) is not None}


def waehle_versatz(log, sammler, fest):
    """Bestimmt den Versatz oder prüft den fest eingestellten.
    Gibt (versatz, abweichung, intervalle) zurück; RuntimeError, wenn unsicher."""
    if fest is not None:
        kandidaten = range(fest - 3 * 3600, fest + 3 * 3600 + 1, INTERVALL)
    else:
        kandidaten = range(INTERVALL - 12 * 3600, INTERVALL + 14 * 3600 + 1, INTERVALL)
    erg = pruefe_versatz(log, sammler, kandidaten)
    if not erg or (fest is not None and fest not in erg):
        raise RuntimeError("zu wenige Sammler-Werte im Zeitraum, um den Zeitversatz zu prüfen "
                           "(läuft der Sammler seit mindestens zwei Stunden?)")
    bester = min(erg, key=lambda v: erg[v][0])
    if fest is None:
        # Eindeutig nur, wenn die Kurven gut passen und weiter entfernte
        # Versätze (mehr als ein Intervall daneben) deutlich schlechter sind.
        andere = [f for v, (f, _) in erg.items() if abs(v - bester) > INTERVALL]
        if erg[bester][0] > MAX_ABWEICHUNG or not andere or min(andere) < erg[bester][0] * 1.3 + 0.01:
            raise RuntimeError(f"Zeitversatz nicht eindeutig bestimmbar (bester {bester} s, Abweichung "
                               f"{erg[bester][0] * 100:.1f} %). Später erneut versuchen, wenn mehr "
                               f"Minutenwerte da sind, oder RCT_LOG_VERSATZ setzen. Nichts geschrieben.")
        return bester, *erg[bester]
    if bester != fest and erg[fest][0] > erg[bester][0] * 1.3 + 0.01:
        raise RuntimeError(f"Zeitversatz passt nicht: konfiguriert {fest} s, Daten passen zu "
                           f"{bester} s. Uhr des Wechselrichters umgestellt? RCT_LOG_VERSATZ in "
                           f"config.env anpassen oder leer lassen (automatisch). Nichts geschrieben.")
    return fest, *erg[fest]


def main():
    ap = argparse.ArgumentParser(description="Lücken in messwerte aus dem Speicher des Wechselrichters füllen")
    ap.add_argument("--tage", type=int, default=2, help="so viele Tage rückwärts (Standard 2)")
    ap.add_argument("--nur-anzeigen", action="store_true", help="nichts schreiben")
    ap.add_argument("-v", "--verbose", action="store_true")
    ap.add_argument("--config", default=CONFIG)
    args = ap.parse_args()

    stempel = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    try:
        cfg = lies_config(args.config)
        zone = zeitzone(cfg)
        fest = int(cfg["RCT_LOG_VERSATZ"]) if cfg.get("RCT_LOG_VERSATZ") else None
        jetzt = int(time.time())
        ab = jetzt - args.tage * 86400 + (fest or 0)

        # 1) Speicher lesen (Sammler pausiert)
        roh, start = {}, time.monotonic()
        with SammlerPause(), socket.create_connection(
                (cfg["RCT_HOST"], int(cfg.get("RCT_PORT") or 8899)), timeout=5) as sock:
            parser = Parser()
            for key, oid in REIHEN.items():
                info = {}
                r, grund = lese_zeitreihe_mit_grund(sock, parser, oid, jetzt + 15 * 3600, ab,
                                                    max_anfragen=20000, info=info)
                if grund in ("keine_antwort", "anfragelimit"):
                    raise RuntimeError(f"Lesen von {key} abgebrochen ({grund}), nach {len(r)} Werten")
                for t, w in r.items():
                    roh.setdefault(t, {})[key] = w
                if args.verbose:
                    print(f"  {key:11} {len(r):6} Werte ({grund}, leer {info['leer']}, Lücken {info['luecken']})")
        if args.verbose:
            print(f"  Lesedauer {time.monotonic() - start:.0f} s")
        pflicht = PFLICHT + tuple(k for k in PFLICHT_BATTERIE if any(k in r for r in roh.values()))
        log = {t: zeile_aus(r) for t, r in roh.items() if all(r.get(k) is not None for k in pflicht)}
        unvollstaendig = len(roh) - len(log)
        if not log:
            raise RuntimeError("keine vollständigen 5-Minuten-Werte im Speicher")

        conn = db_verbinden(cfg)
        try:
            with conn.cursor() as cur:
                # 2) vorhandene Zeilen im Zeitraum
                # (Versatz noch unbekannt, deshalb mit 15 h Reserve)
                von = datetime.fromtimestamp(min(log), timezone.utc).replace(tzinfo=None)
                cur.execute("SELECT ts_utc, " + ", ".join(SPALTEN) + " FROM messwerte WHERE ts_utc >= %s",
                            (von - timedelta(hours=15),))
                db = cur.fetchall()
                belegt, eimer = set(), {}
                for z in db:
                    ts = z[0].replace(tzinfo=timezone.utc).timestamp()
                    beginn = int(ts - ts % INTERVALL)
                    belegt.add(beginn)
                    eimer.setdefault(beginn, []).append(dict(zip(SPALTEN, z[1:])))
                # Sammler-Mittel (Intervalle mit mindestens 4 Minutenwerten)
                sammler = {}
                for beginn, zs in eimer.items():
                    if len(zs) >= 4:
                        sammler[beginn] = {s: statistics.mean(float(z[s]) for z in zs if z[s] is not None)
                                           for s in SPALTEN if any(z[s] is not None for z in zs)}

                # 3) Versatz bestimmen bzw. prüfen
                versatz, abweichung, paare = waehle_versatz(log, sammler, fest)
                if args.verbose or args.nur_anzeigen:
                    print(f"  Zeitversatz {versatz} s ({'automatisch' if fest is None else 'config.env'}), "
                          f"Abweichung {abweichung * 100:.1f} % ({paare} Intervalle)")

                # 4) fehlende Intervalle anlegen
                fehlend = {}
                jetzt_beginn = jetzt - jetzt % INTERVALL
                for t, z in log.items():
                    beginn = t - versatz
                    if beginn % INTERVALL or beginn in belegt or beginn >= jetzt_beginn - INTERVALL:
                        continue
                    fehlend[beginn] = z
                neu = 0
                if fehlend and not args.nur_anzeigen:
                    sql = ("INSERT INTO messwerte (ts_utc, datum, uhrzeit, " + ", ".join(SPALTEN) + ") VALUES ("
                           + ", ".join(["%s"] * (3 + len(SPALTEN))) + ") ON DUPLICATE KEY UPDATE ts_utc = ts_utc")
                    werte = []
                    for beginn in sorted(fehlend):
                        u = datetime.fromtimestamp(beginn, timezone.utc)
                        lokal = u.astimezone(zone)
                        werte.append([u.strftime("%Y-%m-%d %H:%M:%S"), lokal.date().isoformat(),
                                      lokal.strftime("%H:%M:%S")] + [fehlend[beginn][s] for s in SPALTEN])
                    for i in range(0, len(werte), 500):
                        neu += cur.executemany(sql, werte[i:i + 500])
        finally:
            conn.close()
    except Exception as e:  # noqa: BLE001
        print(f"{stempel} FEHLER: {type(e).__name__}: {e}", file=sys.stderr)
        sys.exit(1)

    tage = {}
    for beginn in fehlend:
        d = datetime.fromtimestamp(beginn, zone).date()
        tage[d] = tage.get(d, 0) + 1
    tage_text = ", ".join(f"{d:%d.%m.} ({n})" for d, n in sorted(tage.items())) or "-"
    aktion = "würde anlegen" if args.nur_anzeigen else "neu angelegt"
    print(f"{stempel} OK: {len(log)} Zeitpunkte gelesen, {len(fehlend) if args.nur_anzeigen else neu} "
          f"{aktion}: {tage_text}")
    if unvollstaendig:
        print(f"{stempel} WARNUNG: {unvollstaendig} unvollständige Zeitpunkte übersprungen")


if __name__ == "__main__":
    main()
