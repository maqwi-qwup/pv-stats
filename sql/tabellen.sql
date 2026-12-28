-- Tabellen für pv-stats. Mehrfaches Ausführen schadet nicht.
--   sudo mariadb pvstats < sql/tabellen.sql

-- Messwerte: Leistungen in kW, Batteriestand in %
-- grid_power: negativ = Einspeisung; battery_power: negativ = Laden
CREATE TABLE IF NOT EXISTS messwerte (
  ts_utc          DATETIME      NOT NULL COMMENT 'Zeitstempel in UTC (eindeutig, auch bei Zeitumstellung)',
  datum           DATE          NOT NULL COMMENT 'Datum in Ortszeit',
  uhrzeit         TIME          NOT NULL COMMENT 'Uhrzeit in Ortszeit',
  power_total     DECIMAL(12,4) NULL,
  ac_power_total  DECIMAL(12,4) NULL,
  power_solar_a   DECIMAL(12,4) NULL,
  power_solar_b   DECIMAL(12,4) NULL,
  consumption     DECIMAL(12,4) NULL,
  battery_power   DECIMAL(12,4) NULL,
  grid_power      DECIMAL(12,4) NULL,
  external_power  DECIMAL(12,4) NULL,
  state_of_charge DECIMAL(12,4) NULL,
  PRIMARY KEY (ts_utc),
  KEY idx_datum (datum)
) ENGINE=InnoDB;

-- Tagessummen in kWh
CREATE TABLE IF NOT EXISTS energie_tag (
  datum            DATE          NOT NULL COMMENT 'Tag',
  generation       DECIMAL(12,4) NULL COMMENT 'PV Erzeugung',
  ac_production    DECIMAL(12,4) NULL COMMENT 'AC Erzeugung',
  consumption      DECIMAL(12,4) NULL COMMENT 'Verbrauch',
  self_consumption DECIMAL(12,4) NULL COMMENT 'Eigenverbrauch',
  external_energy  DECIMAL(12,4) NULL COMMENT 'Externe Energie',
  grid_provided    DECIMAL(12,4) NULL COMMENT 'Netzeinspeisung',
  grid_consumed    DECIMAL(12,4) NULL COMMENT 'Netzbezug',
  PRIMARY KEY (datum)
) ENGINE=InnoDB;
