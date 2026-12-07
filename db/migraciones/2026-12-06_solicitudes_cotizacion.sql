-- Migración 2026-12-06: solicitudes de cotización del cliente (tabla nueva; requiere 2026-12-06_cotizaciones.sql).
--   mysql -u <usuario> -p infraexpertdb < db/migraciones/2026-12-06_solicitudes_cotizacion.sql

-- ==========================================
-- SOLICITUDES DE COTIZACIÓN (2026-12-06)
-- El cliente pide una cotización (planta + descripción); los admin de la planta
-- la reciben por correo y la convierten en cotización con precios o la descartan.
-- ==========================================
CREATE TABLE IF NOT EXISTS solicitudes_cotizacion (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  plantId       INT NOT NULL,
  clienteId     INT NOT NULL,
  titulo        VARCHAR(500) NOT NULL,
  descripcion   TEXT NOT NULL,
  estado        ENUM('pendiente','cotizada','descartada') NOT NULL DEFAULT 'pendiente',
  cotizacionId  INT NULL,
  motivoDescarte TEXT NULL,
  atendidaPor   INT NULL,
  fechaAtencion DATETIME NULL,
  createdAt     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_solicitudes_planta_estado (plantId, estado),
  INDEX idx_solicitudes_cliente (clienteId),
  FOREIGN KEY (plantId)      REFERENCES plants(id)       ON DELETE CASCADE,
  FOREIGN KEY (clienteId)    REFERENCES users(id)        ON DELETE CASCADE,
  FOREIGN KEY (cotizacionId) REFERENCES cotizaciones(id) ON DELETE SET NULL,
  FOREIGN KEY (atendidaPor)  REFERENCES users(id)        ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

