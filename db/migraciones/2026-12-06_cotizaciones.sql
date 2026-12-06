-- Migración 2026-12-06: cotizaciones online (tablas nuevas, no toca datos existentes).
-- Ejecutar sobre la BD real (infraexpertdb) con backup previo:
--   mysql -u <usuario> -p infraexpertdb < db/migraciones/2026-12-06_cotizaciones.sql

-- ==========================================
-- COTIZACIONES (2026-12-06)
-- Un admin cotiza trabajos a un cliente (con cuenta o solo nombre + email).
-- Al aprobarse se crea una incidencia o un mantenimiento pendiente.
-- Montos en pesos chilenos enteros; neto + IVA (tasa guardada) = total.
-- ==========================================
CREATE TABLE IF NOT EXISTS cotizacion_numeracion (
  anio   INT PRIMARY KEY,
  ultimo INT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cotizaciones (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  numero            VARCHAR(20) NOT NULL UNIQUE,
  plantId           INT NOT NULL,
  clienteId         INT NULL,
  clienteNombre     VARCHAR(255) NOT NULL,
  clienteEmail      VARCHAR(255) NOT NULL,
  creadoPor         INT NOT NULL,
  titulo            VARCHAR(500) NOT NULL,
  descripcion       TEXT NULL,
  condiciones       TEXT NULL,
  destino           ENUM('incidencia','mantenimiento') NOT NULL DEFAULT 'incidencia',
  tipoMantenimiento ENUM('preventivo','correctivo') NULL,
  estado            ENUM('borrador','enviada','aprobada','rechazada','vencida') NOT NULL DEFAULT 'borrador',
  validezDias       INT NOT NULL DEFAULT 15,
  fechaEnvio        DATETIME NULL,
  fechaVencimiento  DATETIME NULL,
  tasaIva           DECIMAL(5,2) NOT NULL DEFAULT 19.00,
  neto              BIGINT NOT NULL DEFAULT 0,
  iva               BIGINT NOT NULL DEFAULT 0,
  total             BIGINT NOT NULL DEFAULT 0,
  tokenHash         CHAR(64) NULL UNIQUE,
  fechaRespuesta    DATETIME NULL,
  respondidoPor     INT NULL,
  respuestaVia      ENUM('app','link') NULL,
  respuestaIp       VARCHAR(45) NULL,
  motivoRechazo     TEXT NULL,
  incidenciaId      INT NULL,
  mantenimientoId   INT NULL,
  createdAt         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_cotizaciones_planta_estado (plantId, estado),
  INDEX idx_cotizaciones_cliente (clienteId),
  INDEX idx_cotizaciones_email (clienteEmail),
  FOREIGN KEY (plantId)         REFERENCES plants(id)         ON DELETE CASCADE,
  FOREIGN KEY (clienteId)       REFERENCES users(id)          ON DELETE SET NULL,
  FOREIGN KEY (creadoPor)       REFERENCES users(id)          ON DELETE RESTRICT,
  FOREIGN KEY (respondidoPor)   REFERENCES users(id)          ON DELETE SET NULL,
  FOREIGN KEY (incidenciaId)    REFERENCES incidencias(id)    ON DELETE SET NULL,
  FOREIGN KEY (mantenimientoId) REFERENCES mantenimientos(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cotizacion_items (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  cotizacion_id   INT NOT NULL,
  orden           INT NOT NULL DEFAULT 0,
  descripcion     VARCHAR(500) NOT NULL,
  cantidad        DECIMAL(10,2) NOT NULL,
  unidad          VARCHAR(100) NOT NULL,
  precio_unitario BIGINT NOT NULL,
  subtotal        BIGINT NOT NULL,
  FOREIGN KEY (cotizacion_id) REFERENCES cotizaciones(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

