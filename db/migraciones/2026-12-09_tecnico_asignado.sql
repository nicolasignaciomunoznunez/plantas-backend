-- Migración 2026-12-09: técnico asignado a incidencias y mantenimientos.
--   mysql -u <usuario> -p infraexpertdb < db/migraciones/2026-12-09_tecnico_asignado.sql
--
-- tecnicoAsignadoId: el técnico que debe hacer el trabajo (lo elige un admin).
-- Es distinto de userId (quien reportó o programó) y de tecnico_completo_id
-- (quien cerró la incidencia). Si se borra el usuario, la asignación queda vacía.
-- Un cambio por sentencia para que también corra en TiDB.

ALTER TABLE incidencias ADD COLUMN tecnicoAsignadoId INT NULL AFTER tecnico_completo_id;
ALTER TABLE incidencias ADD INDEX idx_incidencias_tecnico_asignado (tecnicoAsignadoId);
ALTER TABLE incidencias ADD CONSTRAINT fk_incidencias_tecnico_asignado
  FOREIGN KEY (tecnicoAsignadoId) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE mantenimientos ADD COLUMN tecnicoAsignadoId INT NULL AFTER estado;
ALTER TABLE mantenimientos ADD INDEX idx_mantenimientos_tecnico_asignado (tecnicoAsignadoId);
ALTER TABLE mantenimientos ADD CONSTRAINT fk_mantenimientos_tecnico_asignado
  FOREIGN KEY (tecnicoAsignadoId) REFERENCES users(id) ON DELETE SET NULL;
