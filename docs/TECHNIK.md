# Technik

## Aufbau

```
Wechselrichter ──TCP 8899──> sammler/ (Python, Cron) ──> MariaDB ──> web/api (PHP, JSON) ──> web/ (JavaScript)
             └──TCP 8899──> web/api/live.php (nur Live-Seite)
```

| Skript | Cron | Aufgabe |
|---|---|---|
| `rct_lesen.py` | – | Protokoll; zeigt von Hand aufgerufen die aktuellen Werte (`--json`) |
| `rct_sammler.py` | jede Minute | aktuelle Werte → `messwerte` |
| `rct_tageswerte.py` | täglich 03:15 | Tagessummen aus dem Speicher → `energie_tag` |
| `rct_minuten_nachholen.py` | täglich 03:45 | füllt Lücken in `messwerte` aus dem 5-Minuten-Speicher |

- Vorhandene Zeilen werden nie überschrieben, alle Skripte können beliebig oft laufen.
- Die beiden täglichen Skripte halten beim Lesen die Sperrdatei `/tmp/rct_sammler.lock`, damit der Sammler solange aussetzt.
- `live.php` speichert jede Antwort 4 Sekunden zwischen; mehrere Browser lösen so nur eine Abfrage aus. Ist der Wechselrichter nicht erreichbar, kommt die letzte Zeile aus `messwerte`.

## Tabellen

Definition: [`sql/tabellen.sql`](../sql/tabellen.sql)

- **`messwerte`**: Leistungen in kW, Batteriestand in %. Minutenwerte vom Sammler, dazwischen 5-Minuten-Mittel aus dem Speicher. Auswertungen deshalb erst je 5-Minuten-Intervall mitteln (Beispiel: `web/api/tag.php`).
- **`energie_tag`**: Tagessummen in kWh.
- **Vorzeichen:** `grid_power` negativ = Einspeisung, `battery_power` negativ = Laden (vermutlich; `live.js` bestimmt die Richtung vorrangig aus PV minus AC-Leistung).
- **Zeitumstellung:** nach `ts_utc` sortieren. Im Herbst kommt eine Stunde in `uhrzeit` doppelt vor.

## Objekt-IDs

Aktuelle Werte (Float, W bzw. 0..1 beim Batteriestand):

| Spalte | Objekt | ID |
|---|---|---|
| `power_solar_a` | `dc_conv.dc_conv_struct[0].p_dc` | 0xB5317B78 |
| `power_solar_b` | `dc_conv.dc_conv_struct[1].p_dc` | 0xAA9AA253 |
| `ac_power_total` | `g_sync.p_ac_sum_lp` | 0xDB2D69AE |
| `consumption` | `g_sync.p_ac_load_sum_lp` | 0x1AC87AA0 |
| `grid_power` | `g_sync.p_ac_grid_sum_lp` | 0x91617C58 |
| `battery_power` | `g_sync.p_acc_lp` | 0x400F015B |
| `state_of_charge` | `battery.soc` | 0x959930BF |
| `external_power` | `io_board.s0_external_power` | 0xE96F1844 |

Die IDs der Tageszähler stehen in `web/api/live.php`, die der Zeitreihen in `rct_tageswerte.py` (`logger.day_*_log_ts`) und `rct_minuten_nachholen.py` (`logger.minutes_*_log_ts`).

## Zeitreihen im Speicher des Wechselrichters

- **Abfrage:** Unix-Zeitstempel (INT32) per WRITE an die Objekt-ID schicken. Die Antwort wiederholt den Zeitstempel, danach folgen Paare (UINT32 Zeitstempel, Float Wert) von Einträgen vor diesem Zeitpunkt. Das WRITE wählt nur den Zeitraum aus und ändert keine Einstellung.
- **Leere Antworten** kommen gelegentlich vor, obwohl ältere Daten da sind. `lese_zeitreihe_mit_grund()` fragt deshalb mehrmals und dann weiter zurück.
- **Tageswerte:** in Wh, gestempelt mit 23:59:59 UTC. Maßgeblich ist das UTC-Datum des Zeitstempels.
- **5-Minuten-Werte:** mittlere Leistung in W. Der Zeitstempel ist das Ende des Intervalls in der Uhrzeit des Wechselrichters, die nicht UTC sein muss. An der Entwicklungsanlage ging sie im Winter 2 Stunden vor. `rct_minuten_nachholen.py` bestimmt den Versatz deshalb aus dem Vergleich mit den Minutenwerten des Sammlers.
- **Reichweite:** 5-Minuten-Werte an der Entwicklungsanlage mindestens 40 Tage, Tageswerte länger.

## Oberfläche erweitern

- **Neue Seite:** Eintrag in `RCT_SEITEN` in `web/assets/navigation.js`. Die Seite braucht oben im `<body>` nur `<header id="kopf"></header>` und `<script src="assets/navigation.js"></script>`.
- **Neue Statistik:** Eintrag in `web/inc/statistiken.php`, die Arten sind dort beschrieben.
- **Gemeinsame Funktionen,** Feldnamen und Farben: `web/assets/common.js`.
