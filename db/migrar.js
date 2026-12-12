// Pone al día una BD que ya existe (por ejemplo la de TiDB Cloud creada con
// db:instalar antes de las migraciones 2026-12-07 y 2026-12-09).
// Uso: npm run db:migrar   (lee MYSQLHOST, MYSQLPORT, MYSQLUSER, MYSQLPASSWORD,
// MYSQLDATABASE y MYSQL_SSL del entorno o de .env)
//
// - db:instalar usa CREATE TABLE IF NOT EXISTS: crea tablas nuevas, pero NO
//   añade columnas a tablas que ya existen. Este script sí.
// - Cada paso comprueba antes en information_schema si ya está aplicado, así
//   que se puede ejecutar las veces que haga falta sin riesgo.
// - Solo añade (tablas, columnas, índices, FK): no borra ni cambia datos.
// - Un cambio por sentencia, para que también corra en TiDB.
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mysql from 'mysql2/promise';
import { datosConexion } from './connectDB.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUTA_MIGRACIONES = path.join(__dirname, 'migraciones');

const nombre = process.env.MYSQLDATABASE;
if (!nombre || !/^[A-Za-z0-9_]+$/.test(nombre)) {
  console.error('❌ Define MYSQLDATABASE (solo letras, números y _).');
  process.exit(1);
}

// Tablas nuevas: sus migraciones son CREATE TABLE IF NOT EXISTS (idempotentes)
const TABLAS_NUEVAS = [
  { tabla: 'dispositivos_push', archivo: '2026-12-07_dispositivos_push.sql' },
  { tabla: 'peticiones_idempotentes', archivo: '2026-12-07_idempotencia.sql' },
];

// Columnas nuevas en tablas existentes (2026-12-09_tecnico_asignado.sql y siguientes)
const COLUMNAS_NUEVAS = [
  {
    tabla: 'incidencias', columna: 'tecnicoAsignadoId',
    columnaSql: 'ALTER TABLE incidencias ADD COLUMN tecnicoAsignadoId INT NULL AFTER tecnico_completo_id',
    indice: 'idx_incidencias_tecnico_asignado',
    indiceSql: 'ALTER TABLE incidencias ADD INDEX idx_incidencias_tecnico_asignado (tecnicoAsignadoId)',
    fkSql: 'ALTER TABLE incidencias ADD CONSTRAINT fk_incidencias_tecnico_asignado FOREIGN KEY (tecnicoAsignadoId) REFERENCES users(id) ON DELETE SET NULL',
  },
  {
    tabla: 'mantenimientos', columna: 'tecnicoAsignadoId',
    columnaSql: 'ALTER TABLE mantenimientos ADD COLUMN tecnicoAsignadoId INT NULL AFTER estado',
    indice: 'idx_mantenimientos_tecnico_asignado',
    indiceSql: 'ALTER TABLE mantenimientos ADD INDEX idx_mantenimientos_tecnico_asignado (tecnicoAsignadoId)',
    fkSql: 'ALTER TABLE mantenimientos ADD CONSTRAINT fk_mantenimientos_tecnico_asignado FOREIGN KEY (tecnicoAsignadoId) REFERENCES users(id) ON DELETE SET NULL',
  },
  // 2026-12-12_resumen_mantenimiento.sql (sin índice ni FK)
  {
    tabla: 'mantenimientos', columna: 'resumenTrabajo',
    columnaSql: 'ALTER TABLE mantenimientos ADD COLUMN resumenTrabajo TEXT NULL AFTER estado',
  },
];

const conexion = await mysql.createConnection({ ...datosConexion(), database: nombre, multipleStatements: true });

const existe = async (sql, params) => {
  const [filas] = await conexion.execute(sql, params);
  return filas[0].n > 0;
};
const existeTabla = (tabla) => existe(
  'SELECT COUNT(*) AS n FROM information_schema.tables WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?',
  [nombre, tabla]
);
const existeColumna = (tabla, columna) => existe(
  'SELECT COUNT(*) AS n FROM information_schema.columns WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?',
  [nombre, tabla, columna]
);
const existeIndice = (tabla, indice) => existe(
  'SELECT COUNT(*) AS n FROM information_schema.statistics WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?',
  [nombre, tabla, indice]
);
const existeFk = (tabla, columna) => existe(
  `SELECT COUNT(*) AS n FROM information_schema.key_column_usage
   WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ? AND REFERENCED_TABLE_NAME = 'users'`,
  [nombre, tabla, columna]
);

let aplicados = 0;
const aplicar = async (descripcion, sql) => {
  console.log(`➕ ${descripcion}`);
  await conexion.query(sql);
  aplicados++;
};

try {
  console.log(`🗄️  Revisando ${nombre} (${process.env.MYSQLHOST})...`);

  for (const { tabla, archivo } of TABLAS_NUEVAS) {
    if (await existeTabla(tabla)) continue;
    await aplicar(`Tabla ${tabla} (${archivo})`, fs.readFileSync(path.join(RUTA_MIGRACIONES, archivo), 'utf8'));
  }

  for (const c of COLUMNAS_NUEVAS) {
    if (!(await existeColumna(c.tabla, c.columna))) await aplicar(`Columna ${c.tabla}.${c.columna}`, c.columnaSql);
    if (c.indice && !(await existeIndice(c.tabla, c.indice))) await aplicar(`Índice ${c.indice}`, c.indiceSql);
    if (c.fkSql && !(await existeFk(c.tabla, c.columna))) await aplicar(`FK ${c.tabla}.${c.columna} → users`, c.fkSql);
  }

  console.log(aplicados ? `✅ ${aplicados} cambio(s) aplicados.` : '✅ La BD ya estaba al día.');
} catch (error) {
  console.error('❌ Error migrando:', error.message);
  process.exitCode = 1;
} finally {
  await conexion.end();
  // connectDB.js abre un pool al importarse: cerrarlo para que el proceso termine
  const { pool } = await import('./connectDB.js');
  await pool.end();
}
