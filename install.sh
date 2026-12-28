#!/bin/bash
# Installiert oder aktualisiert pv-stats auf Raspberry Pi OS / Debian / Ubuntu.
# Aufruf als normaler Benutzer (nicht root) im Projektordner:  ./install.sh
#
# Vorhandene Einstellungen (config.env, inc/config.php) und Daten bleiben erhalten.
# Anderes Web-Verzeichnis:  WEB_ZIEL=/var/www/html/solar ./install.sh
set -euo pipefail

ORDNER="$(cd "$(dirname "$0")" && pwd)"
WEB_ZIEL="${WEB_ZIEL:-/var/www/html/pv-stats}"
CONFIG="$ORDNER/config.env"
WEB_CONFIG="$WEB_ZIEL/inc/config.php"
WEB_USER=pvstats_web

abbruch() { echo "FEHLER: $*" >&2; exit 1; }
frage_ja() { local a=""; read -r -p "$1 [j/N] " a || true; [[ "$a" =~ ^[jJyY] ]]; }
wert() { sed -n "s/^$1=//p" "$CONFIG" | tail -n 1 | sed "s/^[\"']//; s/[\"']\$//"; }
passwort() { python3 -c 'import secrets; print(secrets.token_hex(20))'; }
db_benutzer_da() { [ -n "$(sudo mariadb -N -e "SELECT 1 FROM mysql.global_priv WHERE User='$1' AND Host='localhost'")" ]; }

[ "$(id -u)" -ne 0 ] || abbruch "Bitte als normaler Benutzer starten, nicht mit sudo (sudo wird bei Bedarf aufgerufen)."

# ---------------------------------------------------------------- Pakete
fehlt=()
for p in mariadb-server apache2 libapache2-mod-php php-mysql python3 python3-pymysql cron; do
  dpkg-query -W -f='${Status}' "$p" 2>/dev/null | grep -q "ok installed" || fehlt+=("$p")
done
if [ "${#fehlt[@]}" -gt 0 ]; then
  echo "Fehlende Pakete: ${fehlt[*]}"
  frage_ja "Jetzt installieren?" || abbruch "Pakete fehlen."
  sudo apt-get update
  sudo apt-get install -y "${fehlt[@]}"
fi

# ---------------------------------------------------------------- config.env
if [ -f "$CONFIG" ]; then
  echo "config.env ist vorhanden und bleibt unverändert."
else
  host="${RCT_HOST:-}"
  [ -n "$host" ] || read -r -p "IP-Adresse des Wechselrichters: " host || true
  [[ "$host" =~ ^[A-Za-z0-9.:_-]+$ ]] || abbruch "Ungültige Adresse."
  if db_benutzer_da pvstats; then
    abbruch "Der Datenbankbenutzer 'pvstats' existiert schon, aber config.env fehlt. Alte config.env hierher kopieren oder den Benutzer löschen: sudo mariadb -e \"DROP USER 'pvstats'@'localhost'\""
  fi
  pass="$(passwort)"
  sudo mariadb <<SQL
CREATE DATABASE IF NOT EXISTS pvstats CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
CREATE USER 'pvstats'@'localhost' IDENTIFIED BY '$pass';
GRANT SELECT, INSERT, UPDATE ON pvstats.* TO 'pvstats'@'localhost';
SQL
  ( umask 077
    sed "s/^RCT_HOST=.*/RCT_HOST=$host/; s/^DB_PASS=.*/DB_PASS=$pass/" "$ORDNER/config.env.example" > "$CONFIG" )
  echo "config.env angelegt."
fi

RCT_HOST="$(wert RCT_HOST)"
RCT_PORT="$(wert RCT_PORT)"; RCT_PORT="${RCT_PORT:-8899}"
DB_NAME="$(wert DB_NAME)"; DB_NAME="${DB_NAME:-pvstats}"
[ -n "$RCT_HOST" ] || abbruch "RCT_HOST fehlt in config.env."
[[ "$DB_NAME" =~ ^[A-Za-z0-9_]+$ ]] || abbruch "Ungültiger DB_NAME in config.env."

echo "Verbindung zum Wechselrichter wird geprüft ..."
python3 "$ORDNER/sammler/rct_lesen.py" "$RCT_HOST" --port "$RCT_PORT" \
  || echo "WARNUNG: Wechselrichter nicht erreichbar. Adresse in config.env und $WEB_CONFIG prüfen."

# ---------------------------------------------------------------- Tabellen
sudo mariadb "$DB_NAME" < "$ORDNER/sql/tabellen.sql"

# ---------------------------------------------------------------- Weboberfläche
sudo mkdir -p "$WEB_ZIEL"
# inc/config.php im Ziel bleibt stehen; eine lokale Kopie wird nie übertragen
tar -C "$ORDNER/web" --mode=u=rwX,go=rX --exclude=./inc/config.php -c . | sudo tar -C "$WEB_ZIEL" --no-same-owner -x
if sudo test -f "$WEB_CONFIG"; then
  echo "$WEB_CONFIG ist vorhanden und bleibt unverändert."
else
  if db_benutzer_da "$WEB_USER"; then
    abbruch "Der Datenbankbenutzer '$WEB_USER' existiert schon, aber $WEB_CONFIG fehlt. Datei zurückkopieren oder den Benutzer löschen: sudo mariadb -e \"DROP USER '$WEB_USER'@'localhost'\""
  fi
  pass="$(passwort)"
  sudo mariadb <<SQL
CREATE USER '$WEB_USER'@'localhost' IDENTIFIED BY '$pass';
GRANT SELECT ON \`$DB_NAME\`.* TO '$WEB_USER'@'localhost';
SQL
  sudo install -o root -g www-data -m 640 /dev/null "$WEB_CONFIG"
  sed "s/IP_DES_WECHSELRICHTERS/$RCT_HOST/; s/'rct_port' => 8899/'rct_port' => $RCT_PORT/; s/'dbname' => 'pvstats'/'dbname' => '$DB_NAME'/; s/HIER_PASSWORT_EINTRAGEN/$pass/" \
    "$ORDNER/web/inc/config.example.php" | sudo tee "$WEB_CONFIG" > /dev/null
  echo "$WEB_CONFIG angelegt."
fi

# ---------------------------------------------------------------- Cron
CRON="# pv-stats
* * * * * flock -n /tmp/rct_sammler.lock python3 '$ORDNER/sammler/rct_sammler.py' >> '$ORDNER/sammler.log' 2>&1
15 3 * * * python3 '$ORDNER/sammler/rct_tageswerte.py' >> '$ORDNER/tageswerte.log' 2>&1
45 3 * * * python3 '$ORDNER/sammler/rct_minuten_nachholen.py' >> '$ORDNER/minuten_nachholen.log' 2>&1"

if crontab -l 2>/dev/null | grep -q "rct_sammler.py"; then
  echo "Cron-Einträge sind schon vorhanden."
else
  echo; echo "$CRON"; echo
  if frage_ja "Diese Zeilen in die Crontab von $(id -un) eintragen?"; then
    { crontab -l 2>/dev/null || true; echo "$CRON"; } | crontab -
    echo "Cron-Einträge angelegt."
  else
    echo "Übersprungen. Ohne diese Zeilen werden keine Daten gesammelt."
  fi
fi

echo
echo "Fertig. Oberfläche: http://$(hostname)/$(basename "$WEB_ZIEL")/"
echo "Ältere Tageswerte einmalig holen:  python3 sammler/rct_tageswerte.py --tage 1500 -v"
