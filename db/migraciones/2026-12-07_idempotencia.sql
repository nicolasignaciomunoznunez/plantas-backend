-- Migración 2026-12-07: Idempotency-Key en los POST de creación (tabla nueva).
--   mysql -u <usuario> -p infraexpertdb < db/migraciones/2026-12-07_idempotencia.sql

-- ==========================================
-- PETICIONES IDEMPOTENTES (2026-12-07)
-- La app móvil reintenta los POST que quedaron en cola sin conexión con la
-- misma cabecera Idempotency-Key: si el servidor ya los procesó, responde lo
-- mismo que la primera vez en vez de crear un duplicado. Se guardan 24 horas.
-- ==========================================
CREATE TABLE IF NOT EXISTS peticiones_idempotentes (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id   INT NOT NULL,
  clave        VARCHAR(255) NOT NULL,
  ruta         VARCHAR(500) NOT NULL,             -- método + URL de la petición original
  estado       ENUM('en_proceso','completada') NOT NULL DEFAULT 'en_proceso',
  codigo       SMALLINT NULL,                     -- código HTTP de la respuesta guardada
  respuesta    MEDIUMTEXT NULL,                   -- cuerpo JSON de la respuesta guardada
  createdAt    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_idempotencia_usuario_clave (usuario_id, clave),
  INDEX idx_idempotencia_fecha (createdAt),
  FOREIGN KEY (usuario_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
