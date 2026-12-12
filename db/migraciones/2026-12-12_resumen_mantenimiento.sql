-- Migración 2026-12-12: resumen del trabajo en su propia columna de mantenimientos.
--   mysql -u <usuario> -p infraexpertdb < db/migraciones/2026-12-12_resumen_mantenimiento.sql
--   (o bien: npm run db:migrar, que comprueba antes si ya está aplicada)
--
-- Antes, al completar un mantenimiento, el resumen se pegaba al final de la
-- descripción ("RESUMEN EJECUCIÓN: ..."). Ahora va en resumenTrabajo, igual que
-- en incidencias, y el PDF lo muestra en su sección. Los mantenimientos ya
-- completados conservan el resumen dentro de la descripción: no se tocan datos.

ALTER TABLE mantenimientos ADD COLUMN resumenTrabajo TEXT NULL AFTER estado;
