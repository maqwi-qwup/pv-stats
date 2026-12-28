<?php
// Vorlage: als inc/config.php kopieren und anpassen (install.sh macht das).
//   sudo cp config.example.php config.php
//   sudo chown root:www-data config.php && sudo chmod 640 config.php
//
// Die Datei gibt nur ein Array zurück. Wird sie direkt im Browser
// aufgerufen, erscheint eine leere Seite.

return [
    // Wechselrichter (für die Live-Seite): IP-Adresse oder Name im Heimnetz
    'rct_host' => 'IP_DES_WECHSELRICHTERS',
    'rct_port' => 8899,

    // Datenbank, lokaler Zugriff über den Unix-Socket
    'socket' => '/run/mysqld/mysqld.sock',
    'dbname' => 'pvstats',

    // Benutzer, der nur lesen darf (SELECT)
    'user'   => 'pvstats_web',
    'pass'   => 'HIER_PASSWORT_EINTRAGEN',

    // Optional: eigener DSN, ersetzt socket/dbname (z. B. TCP)
    // 'dsn' => 'mysql:host=127.0.0.1;port=3306;dbname=pvstats;charset=utf8mb4',
];
