#!/usr/bin/env python3
"""
Liest einmal die aktuellen Werte vom RCT-Wechselrichter und schreibt sie als
eine Zeile in die Tabelle `messwerte`. Gedacht für Cron, jede Minute
(richtet install.sh ein, siehe README).

Einheiten: Leistungen in kW, Batteriestand in %.
Zeitstempel: auf die volle Minute abgerundet (UTC), dazu lokales Datum/Uhrzeit.
Eine schon vorhandene Minute wird nie überschrieben.

Einstellungen: config.env im Hauptordner, Vorlage config.env.example.

Ausgabe nur bei Fehlern (Exit-Code 1) oder mit -v.
"""
import argparse
import os
import sys
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

HIER = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HIER)
from rct_lesen import WERTE, lese_werte  # noqa: E402

CONFIG = os.path.join(os.path.dirname(HIER), "config.env")
KW_SPALTEN = ("power_solar_a", "power_solar_b", "ac_power_total", "consumption",
              "grid_power", "battery_power", "external_power")
SPALTEN = ("power_total",) + KW_SPALTEN + ("state_of_charge",)


def lies_config(pfad):
    cfg = {}
    with open(pfad, encoding="utf-8") as f:
        for zeile in f:
            zeile = zeile.strip()
            if not zeile or zeile.startswith("#") or "=" not in zeile:
                continue
            k, v = zeile.split("=", 1)
            v = v.strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
                v = v[1:-1]
            cfg[k.strip().removeprefix("export ").strip()] = v
    # Umgebungsvariablen gehen vor (praktisch zum Testen)
    for k in list(cfg) + ["RCT_HOST", "RCT_PORT", "RCT_LOG_VERSATZ", "ZEITZONE", "DB_SOCKET"]:
        if k in os.environ:
            cfg[k] = os.environ[k]
    if not cfg.get("RCT_HOST"):
        raise RuntimeError("RCT_HOST fehlt in config.env")
    return cfg


def zeitzone(cfg):
    return ZoneInfo(cfg.get("ZEITZONE") or "Europe/Berlin")


def umrechnen(roh):
    """W -> kW, SOC 0..1 -> %, PV Gesamt = A + B."""
    zeile = {k: (None if roh.get(k) is None else round(roh[k] / 1000.0, 4)) for k in KW_SPALTEN}
    soc = roh.get("state_of_charge")
    zeile["state_of_charge"] = None if soc is None else round(soc * 100.0, 4)
    a, b = zeile["power_solar_a"], zeile["power_solar_b"]
    zeile["power_total"] = None if a is None and b is None else round((a or 0) + (b or 0), 4)
    return zeile


def db_verbinden(cfg):
    import pymysql
    args = dict(user=cfg["DB_USER"], password=cfg.get("DB_PASS", ""),
                database=cfg.get("DB_NAME") or "pvstats", charset="utf8mb4", autocommit=True)
    host = cfg.get("DB_HOST") or "localhost"
    if host == "localhost":
        args["unix_socket"] = cfg.get("DB_SOCKET") or "/run/mysqld/mysqld.sock"
    else:
        args["host"] = host
    return pymysql.connect(**args)


def speichern(conn, ts_utc, zeile, zone):
    lokal = ts_utc.astimezone(zone)
    sql = ("INSERT INTO messwerte (ts_utc, datum, uhrzeit, " + ", ".join(SPALTEN) + ") "
           "VALUES (" + ", ".join(["%s"] * (3 + len(SPALTEN))) + ") "
           "ON DUPLICATE KEY UPDATE ts_utc = ts_utc")
    werte = [ts_utc.strftime("%Y-%m-%d %H:%M:%S"), lokal.date().isoformat(),
             lokal.strftime("%H:%M:%S")] + [zeile[s] for s in SPALTEN]
    with conn.cursor() as cur:
        return cur.execute(sql, werte)  # 1 = neu, 0 = schon vorhanden


def main():
    ap = argparse.ArgumentParser(description="Eine Minute Messwerte vom RCT-Wechselrichter speichern")
    ap.add_argument("-v", "--verbose", action="store_true", help="auch bei Erfolg ausgeben")
    ap.add_argument("--config", default=CONFIG)
    args = ap.parse_args()

    jetzt = datetime.now(timezone.utc)
    ts = jetzt.replace(second=0, microsecond=0)
    stempel = jetzt.astimezone().strftime("%Y-%m-%d %H:%M:%S")

    try:
        cfg = lies_config(args.config)
        zone = zeitzone(cfg)
        roh = lese_werte(cfg["RCT_HOST"], int(cfg.get("RCT_PORT") or 8899), werte=WERTE)
        if all(v is None for v in roh.values()):
            raise RuntimeError("keine Antwort vom Wechselrichter")
        fehlend = [k for k, v in roh.items() if v is None]
        zeile = umrechnen(roh)
        conn = db_verbinden(cfg)
        try:
            neu = speichern(conn, ts, zeile, zone)
        finally:
            conn.close()
    except Exception as e:  # noqa: BLE001 - jede Ursache soll im Log landen
        print(f"{stempel} FEHLER: {type(e).__name__}: {e}", file=sys.stderr)
        sys.exit(1)

    if fehlend:
        print(f"{stempel} WARNUNG: ohne Antwort: {', '.join(fehlend)}")
    if args.verbose:
        status = "gespeichert" if neu else "schon vorhanden"
        print(f"{stempel} {ts:%H:%M} UTC {status}: "
              + ", ".join(f"{k}={zeile[k]}" for k in SPALTEN))


if __name__ == "__main__":
    main()
