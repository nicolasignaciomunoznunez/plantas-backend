-- ==========================================
-- MIGRACIÓN 2026-12-05: normalización e integridad
-- Para una BD ya en uso (infraexpertdb). NO la ejecutes sin backup:
--   mysqldump -u root -p infraexpertdb > backup_antes_migracion.sql
-- Ejecutar con:
--   mysql -u root -p infraexpertdb < db/migraciones/2026-12-05_normalizacion.sql
-- Requiere MySQL 8.0+. Despliega el código nuevo junto con esta migración:
-- el código antiguo usa usuario_plantas.tipo_usuario y fallaría sin esa columna.
-- ==========================================

-- ------------------------------------------
-- 0. Diagnóstico (opcional, ejecútalo antes a mano)
-- Asignaciones cuyo tipo_usuario no coincide con users.rol.
-- Tras la migración, estas filas pasan a tratarse según users.rol.
-- ------------------------------------------
-- SELECT up.usuario_id, u.nombre, u.rol, up.tipo_usuario, up.planta_id
-- FROM usuario_plantas up JOIN users u ON u.id = up.usuario_id
-- WHERE up.tipo_usuario <> u.rol;

-- Procedimiento auxiliar: reemplaza la FK de una columna (las FK del schema
-- no tienen nombre explícito, así que se busca en information_schema).
DROP PROCEDURE IF EXISTS cambiar_fk;
DELIMITER //
CREATE PROCEDURE cambiar_fk(
  IN p_tabla VARCHAR(64), IN p_columna VARCHAR(64),
  IN p_ref_tabla VARCHAR(64), IN p_on_delete VARCHAR(20)
)
BEGIN
  DECLARE v_fk VARCHAR(64);
  SELECT CONSTRAINT_NAME INTO v_fk
  FROM information_schema.KEY_COLUMN_USAGE
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_tabla
    AND COLUMN_NAME = p_columna AND REFERENCED_TABLE_NAME = p_ref_tabla
  LIMIT 1;

  IF v_fk IS NOT NULL THEN
    SET @sql = CONCAT('ALTER TABLE `', p_tabla, '` DROP FOREIGN KEY `', v_fk, '`');
    PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
  END IF;

  SET @sql = CONCAT('ALTER TABLE `', p_tabla, '` ADD CONSTRAINT `fk_', p_tabla, '_', p_columna,
                    '` FOREIGN KEY (`', p_columna, '`) REFERENCES `', p_ref_tabla,
                    '`(id) ON DELETE ', p_on_delete);
  PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
END //
DELIMITER ;

-- ------------------------------------------
-- 1. Borrar un usuario ya no borra su historial (CASCADE -> RESTRICT)
-- ------------------------------------------
CALL cambiar_fk('incidencias',    'userId',      'users', 'RESTRICT');
CALL cambiar_fk('mantenimientos', 'userId',      'users', 'RESTRICT');
CALL cambiar_fk('reportes',       'generadoPor', 'users', 'RESTRICT');

DROP PROCEDURE IF EXISTS cambiar_fk;

-- ------------------------------------------
-- 2. usuario_plantas.tipo_usuario duplicaba users.rol
-- Se guarda una copia de la tabla antes de quitar la columna.
-- ------------------------------------------
CREATE TABLE IF NOT EXISTS usuario_plantas_backup_20261205 AS
  SELECT * FROM usuario_plantas;

ALTER TABLE usuario_plantas DROP COLUMN tipo_usuario;

-- ------------------------------------------
-- 3. incidencias: fechaCompletado duplicaba fechaResolucion (y nunca se escribía)
-- Se rescata cualquier valor antes de borrar la columna.
-- ------------------------------------------
UPDATE incidencias
SET fechaResolucion = fechaCompletado
WHERE fechaResolucion IS NULL AND fechaCompletado IS NOT NULL;

ALTER TABLE incidencias DROP COLUMN fechaCompletado;

-- ------------------------------------------
-- 4. Índices para las consultas más frecuentes
-- ------------------------------------------
ALTER TABLE plant_data
  ADD INDEX idx_plant_data_planta_timestamp (plantId, timestamp);

ALTER TABLE incidencias
  ADD INDEX idx_incidencias_planta_estado_fecha (plantId, estado, fechaReporte);

ALTER TABLE mantenimientos
  ADD INDEX idx_mantenimientos_estado_fecha (estado, fechaProgramada);

-- Cuando verifiques que todo funciona:
-- DROP TABLE usuario_plantas_backup_20261205;
