-- ==========================================
-- MIGRACIÓN 2026-12-05: seguridad del OTP y del restablecimiento de contraseña
-- Haz backup antes:
--   mysqldump -u root -p infraexpertdb > backup_antes_seguridad_otp.sql
-- Ejecutar con:
--   mysql -u root -p infraexpertdb < db/migraciones/2026-12-05_seguridad_otp.sql
-- Despliega el código nuevo junto con esta migración: el código usa
-- verificationAttempts y passwordChangedAt, que no existen antes de ejecutarla.
-- ==========================================

-- ------------------------------------------
-- 0. Diagnóstico (opcional, ejecútalo antes a mano)
-- a) Usuarios sin verificar: con el código nuevo NO pueden usar rutas protegidas
--    (antes podían, con el token del registro). Deben pedir un código nuevo en
--    POST /api/auth/reenviar-codigo, o márcalos verificados a mano (ver punto 3).
-- SELECT id, nombre, email, rol, createdAt FROM users WHERE isVerified = FALSE;
--
-- b) Cuentas con rol elevado: antes el registro público aceptaba "rol" desde el body,
--    así que cualquiera pudo crearse como superadmin/admin. Revisa que todas sean legítimas.
-- SELECT id, nombre, email, rol, isVerified, createdAt FROM users
-- WHERE rol IN ('superadmin', 'admin') ORDER BY createdAt;
-- ------------------------------------------

-- 1. Columnas nuevas y tamaño del hash (SHA-256 en hex = 64 caracteres)
ALTER TABLE users
  MODIFY COLUMN verificationToken VARCHAR(64) NULL,
  ADD COLUMN verificationAttempts INT NOT NULL DEFAULT 0 AFTER verificationTokenExpiresAt,
  ADD COLUMN passwordChangedAt DATETIME NULL AFTER resetTokenExpiresAt;

-- 2. Los códigos y tokens pendientes estaban en texto plano y ya no coinciden con el
--    formato hasheado: se anulan. Los usuarios piden un código o link nuevo.
UPDATE users SET verificationToken = NULL, verificationTokenExpiresAt = NULL
WHERE verificationToken IS NOT NULL;
UPDATE users SET resetToken = NULL, resetTokenExpiresAt = NULL
WHERE resetToken IS NOT NULL;

-- 3. (Opcional) Marcar como verificados usuarios antiguos de confianza, uno por uno:
-- UPDATE users SET isVerified = TRUE WHERE id IN (...);
