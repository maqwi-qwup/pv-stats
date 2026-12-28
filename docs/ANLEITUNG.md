# How-to: pv-stats installieren

pv-stats liest einen Wechselrichter von RCT Power direkt im Heimnetz aus, speichert die Werte auf einem Raspberry Pi und zeigt sie im Browser an. Diese Anleitung führt von null bis zur laufenden Oberfläche.

Das Projekt ist inoffiziell und hat keine Verbindung zu RCT Power. Es liest nur Werte und ändert keine Einstellungen am Wechselrichter.

## 1. Vorbereiten

- Raspberry Pi mit Raspberry Pi OS (oder ein Rechner mit Debian oder Ubuntu), der dauerhaft läuft
- Ein normaler Benutzer mit `sudo`-Rechten, Zugriff per SSH oder direkt am Gerät
- Wechselrichter und Raspberry Pi im selben Heimnetz, nicht im Gastnetz
- IP-Adresse des Wechselrichters: steht in der Geräteliste des Routers

Stelle im Router ein, dass der Wechselrichter immer dieselbe IP-Adresse bekommt. Sonst bricht die Aufzeichnung ab, sobald sie sich ändert.

## 2. Verbindung testen

Dieser Schritt installiert außer Git nichts und zeigt, ob der Wechselrichter antwortet. Ersetze `192.168.x.y` durch seine IP-Adresse:

```bash
sudo apt install -y git
git clone https://github.com/maqwi-qwup/pv-stats.git
cd pv-stats
python3 sammler/rct_lesen.py 192.168.x.y
```

Erwartet wird eine Liste wie diese (Beispielwerte):

```
PV-Generator A             1359.6 W
PV-Generator B              906.4 W
Hausverbrauch               930.3 W
Netz                       -534.3 W
```

Beim Netz bedeutet ein negativer Wert Einspeisung. Erscheint eine Fehlermeldung, erst die IP-Adresse und das Netz prüfen, dann weitermachen.

## 3. Installieren

Im Ordner `pv-stats` als normaler Benutzer starten, also ohne `sudo` davor:

```bash
./install.sh
```

Das Skript fragt nach:

1. **Fehlende Pakete installieren?** Mit `j` bestätigen (Apache, PHP, MariaDB, Python-Datenbankmodul).
2. **IP-Adresse des Wechselrichters:** dieselbe wie in Schritt 2.
3. **Zeilen in die Crontab eintragen?** Mit `j` bestätigen. Ohne diese Zeilen werden keine Daten gesammelt.

Datenbank, Benutzer und zufällige Passwörter legt es selbst an. Am Ende steht `Fertig` und die Adresse der Oberfläche.

## 4. Oberfläche öffnen

Im Browser `http://<IP des Raspberry Pi>/pv-stats/` aufrufen. Die Live-Seite zeigt sofort Werte, die anderen Seiten füllen sich nach und nach:

| Seite | Zeigt Daten |
|---|---|
| Live | sofort |
| Tagesverlauf | nach wenigen Minuten; „Neuester Tag“ wählen |
| Energie, Jahresvergleich, Jahreskurven, Statistik | nach der ersten Nacht (03:15 Uhr) oder sofort nach Schritt 5 |

Die Oberfläche hat keine Anmeldung. Betreibe sie nur im Heimnetz und richte keine Portfreigabe ein, auch nicht für Port 8899 des Wechselrichters. Für unterwegs eignet sich ein VPN.

## 5. Ältere Daten holen

Der Wechselrichter speichert Werte auch selbst. Wie weit sie zurückreichen, hängt vom Gerät ab.

Tagessummen, gleich nach der Installation:

```bash
python3 sammler/rct_tageswerte.py --tage 1500 -v
```

5-Minuten-Werte, frühestens zwei Stunden nach der Installation:

```bash
python3 sammler/rct_minuten_nachholen.py --tage 40 -v
```

Der zweite Befehl dauert für 40 Tage etwa 26 Minuten. Beide Befehle überschreiben nichts und können beliebig oft laufen.

## 6. Wenn etwas nicht klappt

Die Log-Dateien liegen im Ordner `pv-stats`.

| Problem | Lösung |
|---|---|
| Live: „Wechselrichter nicht erreichbar“ | Schritt 2 wiederholen. Hat sich die IP-Adresse geändert, in `config.env` und in `/var/www/html/pv-stats/inc/config.php` anpassen |
| Tagesverlauf bleibt leer | `crontab -l` muss `rct_sammler.py` enthalten; Fehler stehen in `sammler.log` |
| Energie und Statistik bleiben leer | Ersten Befehl aus Schritt 5 ausführen; Fehler der nächtlichen Läufe stehen in `tageswerte.log` |
| „zu wenige Sammler-Werte“ oder „Zeitversatz nicht eindeutig bestimmbar“ | Einige Stunden warten und den zweiten Befehl aus Schritt 5 wiederholen |
| Andere Fehlermeldung im Browser | `sudo tail /var/log/apache2/error.log` |

Bleibt das Problem, hilft ein [Issue auf GitHub](https://github.com/maqwi-qwup/pv-stats/issues). Entferne vorher Passwörter und IP-Adressen aus kopierten Texten.

## Aktualisieren

Einstellungen und Daten bleiben dabei erhalten:

```bash
cd ~/pv-stats
git pull
./install.sh
```
