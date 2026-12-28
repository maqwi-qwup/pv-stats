# pv-stats

Lokale Auswertung für Solaranlagen mit einem Wechselrichter von **RCT Power**: Ein Raspberry Pi (oder ein anderer Linux-Rechner) liest den Wechselrichter direkt im Heimnetz aus, speichert die Werte in MariaDB und zeigt sie im Browser an. Kein Portal, keine Cloud, kein Benutzerkonto.

*English: Local monitoring for RCT Power solar inverters. Reads the inverter over the LAN (TCP port 8899), stores the data in MariaDB and shows it in a web interface. The interface is currently in German only.*

> **Inoffizielles Projekt** ohne Verbindung zu RCT Power. Benutzung auf eigene Gefahr, ohne Gewähr (siehe [Lizenz](#lizenz)). Die Skripte lesen nur Werte und ändern keine Einstellungen am Wechselrichter.

## Funktionen

- **Live:** Stromfluss zwischen PV, Batterie, Netz und Haus, alle 5 oder 10 Sekunden
- **Tagesverlauf:** Leistungen und Batteriestand im 5-Minuten-Raster
- **Energie:** Tag, Woche, Monat und Jahr als Säulen
- **Jahresvergleich** und **Jahreskurven**
- **Statistik:** Autarkiegrad, Eigenverbrauchsquote, Rekorde, Serien; eigene Statistiken in `web/inc/statistiken.php`
- **Lücken füllen:** Nach einem Ausfall werden fehlende Werte aus dem Speicher des Wechselrichters nachgeholt.

## Voraussetzungen

- Wechselrichter von RCT Power, im Heimnetz über TCP-Port 8899 erreichbar
- Raspberry Pi OS, Debian oder Ubuntu mit Python ab 3.9, PHP ab 7.4, Apache und MariaDB (fehlende Pakete installiert `install.sh`)
- Am besten eine feste IP-Adresse für den Wechselrichter (im Router einstellen)

Entwickelt und im Einsatz an einer Anlage mit zwei PV-Strings und Batterie. Anlagen ohne Batterie oder mit nur einem String sind vorgesehen, aber noch nicht an echten Geräten getestet. Rückmeldungen gern als Issue.

## Installation

Ausführlich, Schritt für Schritt: [docs/ANLEITUNG.md](docs/ANLEITUNG.md). Kurzfassung:

Zuerst prüfen, ob der Wechselrichter antwortet (IP-Adresse anpassen; braucht nur Python):

```bash
git clone https://github.com/maqwi-qwup/pv-stats.git
cd pv-stats
python3 sammler/rct_lesen.py 192.168.x.y
```

Dann installieren:

```bash
./install.sh
```

Das Skript

1. installiert nach Rückfrage fehlende Pakete,
2. fragt nach der IP-Adresse des Wechselrichters,
3. legt Datenbank und zwei Benutzer mit zufälligen Passwörtern an (`pvstats` zum Schreiben, `pvstats_web` nur zum Lesen),
4. kopiert die Oberfläche nach `/var/www/html/pv-stats`,
5. trägt nach Rückfrage die Cron-Aufträge ein.

Danach ist die Oberfläche unter `http://<raspi>/pv-stats/` erreichbar. Die Live-Seite geht sofort, die übrigen Seiten füllen sich nach und nach.

**Vergangenheit holen**, soweit der Wechselrichter sie noch gespeichert hat:

```bash
# Tagessummen
python3 sammler/rct_tageswerte.py --tage 1500 -v

# 5-Minuten-Werte; erst, wenn der Sammler mindestens zwei Stunden läuft.
# 40 Tage dauern etwa 26 Minuten.
python3 sammler/rct_minuten_nachholen.py --tage 40 -v
```

## Sicherheit

- Die Oberfläche hat **keine Anmeldung**. Nur im Heimnetz betreiben und nicht per Portfreigabe ins Internet stellen; von unterwegs am besten per VPN.
- Port 8899 des Wechselrichters ebenfalls nie freigeben.
- Zugangsdaten stehen nur in `config.env` und `inc/config.php`. Beide sind in `.gitignore` eingetragen.
- Vor dem Veröffentlichen von Logs oder Screenshots: Verbrauchsdaten verraten, wann jemand zu Hause ist.

## Einstellungen

| Datei | Inhalt |
|---|---|
| `config.env` | Wechselrichter, Zeitzone und Datenbank für die Sammelskripte (Vorlage: `config.env.example`) |
| `/var/www/html/pv-stats/inc/config.php` | Wechselrichter und Datenbank für die Oberfläche (Vorlage: `web/inc/config.example.php`) |

Ändert sich die IP-Adresse des Wechselrichters, muss sie in **beiden** Dateien angepasst werden.

## Aktualisieren

```bash
git pull
./install.sh
```

Einstellungen und Daten bleiben erhalten. Alle anderen Dateien im Web-Verzeichnis werden überschrieben, auch `inc/statistiken.php`; eigene Statistiken deshalb in `web/inc/statistiken.php` im Projektordner eintragen.

## Fehlersuche

| Problem | Prüfen |
|---|---|
| „Wechselrichter nicht erreichbar“ | `python3 sammler/rct_lesen.py <IP>`; IP-Adresse geändert? |
| Tagesverlauf bleibt leer | `sammler.log`; Cron eingetragen (`crontab -l`)? |
| Energie, Vergleich und Statistik leer | `tageswerte.log`; der erste Lauf ist nachts um 03:15 |
| „Zeitversatz nicht eindeutig bestimmbar“ | Der Sammler braucht mehr Minutenwerte, später erneut versuchen |
| Fehlermeldung in der Oberfläche | `/var/log/apache2/error.log` |

## Deinstallieren

```bash
crontab -e                                  # Zeilen unter "# pv-stats" löschen
sudo rm -r /var/www/html/pv-stats
sudo mariadb -e "DROP DATABASE pvstats; DROP USER pvstats@localhost, pvstats_web@localhost;"   # löscht alle Daten
```

## Technik

Aufbau, Tabellen, Objekt-IDs und Einzelheiten zum Speicher des Wechselrichters: [docs/TECHNIK.md](docs/TECHNIK.md)

## Lizenz

[GPL-3.0](LICENSE). Enthält [Chart.js](https://www.chartjs.org) 4.4.1 (MIT-Lizenz, siehe `web/assets/chart.LICENSE.txt`). Die Objekt-IDs stammen aus dem Projekt [python-rctclient](https://github.com/svalouch/python-rctclient) (GPL-3.0).
