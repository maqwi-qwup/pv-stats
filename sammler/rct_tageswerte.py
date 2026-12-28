#!/usr/bin/env python3
"""
Schreibt Tagessummen aus dem internen Speicher (Logger) des RCT-Wechselrichters
in die Tabelle `energie_tag`.

- Liest die Tages-Zeitreihen der letzten N Tage (Standard 14) und legt jeden
  fehlenden, abgeschlossenen Tag an. Vorhandene Zeilen werden nie überschrieben.
  So holt jeder Lauf auch ausgefallene Nächte nach.
- Der Wechselrichter stempelt jeden Tag mit 23:59:59 UTC; maßgeblich ist das
  UTC-Datum des Zeitstempels.
- Werte kommen in Wh und werden in kWh gespeichert; Einspeisung ggf. negativ,
  daher Beträge.
- Der laufende Tag wird nie gespeichert.

Cron: täglich, nach 02:00, weil der Vortag im Sommer (MESZ) erst um 01:59:59
Ortszeit abgeschlossen ist (richtet install.sh ein, siehe README).

Nach der Installation einmalig die Vergangenheit holen, soweit der
Wechselrichter sie noch gespeichert hat:
  python3 sammler/rct_tageswerte.py --tage 1500 -v

Nur anzeigen, nichts schreiben:
  python3 sammler/rct_tageswerte.py --tage 30 --nur-anzeigen
"""
import argparse
import os
import socket
import sys
import time
from datetime import datetime, timezone

HIER = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HIER)
from rct_lesen import Parser, SammlerPause, lese_zeitreihe  # noqa: E402
from rct_sammler import CONFIG, db_verbinden, lies_config, zeitzone  # noqa: E402

REIHEN = {
    "ea":         0xFCF4E78D,  # logger.day_ea_log_ts          PV A
    "eb":         0x0DF164DE,  # logger.day_eb_log_ts          PV B
    "eac":        0xE04C3900,  # logger.day_eac_log_ts         AC
    "eload":      0xCA6D6472,  # logger.day_eload_log_ts       Haushalt
    "egrid_feed": 0xB20D1AD6,  # logger.day_egrid_feed_log_ts  Einspeisung
    "egrid_load": 0x05C7CFB1,  # logger.day_egrid_load_log_ts  Netzbezug
    "eext":       0x60A9A532,  # logger.day_eext_log_ts        extern (S0)
}
# Ohne diese Reihen wird ein Tag nicht angelegt (er könnte später nicht mehr
# korrigiert werden, weil vorhandene Zeilen nie überschrieben werden).
PFLICHT = ("ea", "eac", "eload", "egrid_feed", "egrid_load")

SPALTEN = ("generation", "ac_production", "consumption", "self_consumption",
           "external_energy", "grid_provided", "grid_consumed")

# Mögliche Definitionen von self_consumption. Sind schon Tage in der Tabelle
# (z. B. aus einer anderen Quelle importiert), wird die dort passende Formel
# weiterverwendet, damit die Reihe einheitlich bleibt.
EIGENVERBRAUCH = {
    "erzeugung_minus_einspeisung": lambda z: z["generation"] - z["grid_provided"],
    "verbrauch_minus_netzbezug":   lambda z: z["consumption"] - z["grid_consumed"],
}
EIGENVERBRAUCH_STANDARD = "erzeugung_minus_einspeisung"


def kwh(wh):
    return None if wh is None else round(abs(wh) / 1000.0, 4)


def zeilen_bauen(reihen):
    """{datum: zeile} aus den Rohreihen; nur Tage mit allen Pflichtreihen."""
    tage = {}
    for key, eintraege in reihen.items():
        for t, w in eintraege.items():
            d = datetime.fromtimestamp(t, timezone.utc).date()
            tage.setdefault(d, {})[key] = w
    zeilen, unvollstaendig = {}, []
    for d, r in tage.items():
        if any(r.get(k) is None for k in PFLICHT):
            unvollstaendig.append(d)
            continue
        zeilen[d] = {
            "generation":      round(kwh(r["ea"]) + (kwh(r.get("eb")) or 0), 4),
            "ac_production":   kwh(r["eac"]),
            "consumption":     kwh(r["eload"]),
            "external_energy": kwh(r.get("eext")),
            "grid_provided":   kwh(r["egrid_feed"]),
            "grid_consumed":   kwh(r["egrid_load"]),
        }
    return zeilen, sorted(unvollstaendig)


def eigenverbrauch_formel(cur):
    """Welche Formel trifft die vorhandenen Werte? Fällt auf den Standard zurück."""
    cur.execute("SELECT generation, consumption, grid_provided, grid_consumed, self_consumption "
                "FROM energie_tag WHERE self_consumption IS NOT NULL AND generation IS NOT NULL "
                "AND consumption IS NOT NULL AND grid_provided IS NOT NULL AND grid_consumed IS NOT NULL")
    daten = [dict(zip(("generation", "consumption", "grid_provided", "grid_consumed", "sc"),
                      map(float, z))) for z in cur.fetchall()]
    if len(daten) < 10:
        return EIGENVERBRAUCH_STANDARD, None
    fehler = {name: sum(abs(f(z) - z["sc"]) for z in daten) / len(daten)
              for name, f in EIGENVERBRAUCH.items()}
    name = min(fehler, key=fehler.get)
    return name, fehler[name]


def main():
    ap = argparse.ArgumentParser(description="Tagessummen vom RCT-Wechselrichter nach energie_tag")
    ap.add_argument("--tage", type=int, default=14, help="so viele Tage rückwärts prüfen (Standard 14)")
    ap.add_argument("--nur-anzeigen", action="store_true", help="nichts schreiben")
    ap.add_argument("-v", "--verbose", action="store_true")
    ap.add_argument("--config", default=CONFIG)
    args = ap.parse_args()

    stempel = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    try:
        cfg = lies_config(args.config)
        heute = datetime.now(zeitzone(cfg)).date()
        jetzt = int(time.time())
        ab = jetzt - (args.tage + 1) * 86400
        reihen = {}
        with SammlerPause(), socket.create_connection(
                (cfg["RCT_HOST"], int(cfg.get("RCT_PORT") or 8899)), timeout=5) as sock:
            parser = Parser()
            for key, oid in REIHEN.items():
                reihen[key] = lese_zeitreihe(sock, parser, oid, jetzt, ab)
        if not any(reihen.values()):
            raise RuntimeError("keine Tageswerte vom Wechselrichter erhalten")

        zeilen, unvollstaendig = zeilen_bauen(reihen)
        zeilen = {d: z for d, z in zeilen.items() if d < heute}  # laufenden Tag nie speichern

        conn = db_verbinden(cfg)
        try:
            with conn.cursor() as cur:
                formel, fehler = eigenverbrauch_formel(cur)
                for z in zeilen.values():
                    z["self_consumption"] = round(EIGENVERBRAUCH[formel](z), 4)
                cur.execute("SELECT datum FROM energie_tag WHERE datum >= %s",
                            (min(zeilen) if zeilen else heute,))
                vorhanden = {r[0] for r in cur.fetchall()}
                fehlend = sorted(d for d in zeilen if d not in vorhanden)

                if args.verbose or args.nur_anzeigen:
                    info = "" if fehler is None else f" (mittl. Abweichung zu vorhandenen Werten {fehler:.3f} kWh)"
                    print(f"self_consumption = {formel}{info}")
                    print(f"{'Datum':10} {'':4} " + " ".join(f"{s[:12]:>12}" for s in SPALTEN))
                    for d in sorted(zeilen):
                        mark = "neu" if d in fehlend else "da"
                        print(f"{d:%d.%m.%Y} {mark:4} " + " ".join(
                            f"{zeilen[d][s]:12.2f}" if zeilen[d][s] is not None else f"{'-':>12}"
                            for s in SPALTEN))

                neu = 0
                if not args.nur_anzeigen:
                    sql = ("INSERT INTO energie_tag (datum, " + ", ".join(SPALTEN) + ") VALUES ("
                           + ", ".join(["%s"] * (1 + len(SPALTEN))) + ") ON DUPLICATE KEY UPDATE datum = datum")
                    for d in fehlend:
                        neu += cur.execute(sql, [d.isoformat()] + [zeilen[d][s] for s in SPALTEN])
        finally:
            conn.close()
    except Exception as e:  # noqa: BLE001
        print(f"{stempel} FEHLER: {type(e).__name__}: {e}", file=sys.stderr)
        sys.exit(1)

    tage_text = ", ".join(f"{d:%d.%m.}" for d in fehlend) if fehlend else "-"
    aktion = "würde anlegen" if args.nur_anzeigen else "neu angelegt"
    print(f"{stempel} OK: {len(zeilen)} Tage gelesen, {len(fehlend)} {aktion}: {tage_text}")
    if unvollstaendig:
        print(f"{stempel} WARNUNG: unvollständige Tage übersprungen: "
              + ", ".join(f"{d:%d.%m.%Y}" for d in unvollstaendig))


if __name__ == "__main__":
    main()
