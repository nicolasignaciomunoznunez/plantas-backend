-- Migración 2026-12-07: dispositivos para notificaciones push de la app móvil (tabla nueva).
--   mysql -u <usuario> -p infraexpertdb < db/migraciones/2026-12-07_dispositivos_push.sql

-- ==========================================
-- DISPOSITIVOS PUSH (2026-12-07)
-- Token de Expo Push de cada teléfono con la app móvil. Un token pertenece a
-- un solo usuario: si otro inicia sesión en ese teléfono, el token pasa a él.
-- ==========================================
CREATE TABLE IF NOT EXISTS dispositivos_push (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id INT NOT NULL,
  token      VARCHAR(255) NOT NULL,
  plataforma ENUM('ios','android') NULL,
  createdAt  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_dispositivos_push_token (token),
  INDEX idx_dispositivos_push_usuario (usuario_id),
  FOREIGN KEY (usuario_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
