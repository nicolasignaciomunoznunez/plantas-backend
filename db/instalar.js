// Crea las tablas en una BD nueva (por ejemplo TiDB Cloud) a partir de db/schema.sql.
// Uso: npm run db:instalar   (lee MYSQLHOST, MYSQLPORT, MYSQLUSER, MYSQLPASSWORD,
// MYSQLDATABASE y MYSQL_SSL del entorno o de .env)
//
// - schema.sql ya incluye todas las migraciones de db/migraciones/: en una BD
//   nueva NO hay que ejecutarlas.
// - Usa CREATE ... IF NOT EXISTS: no borra ni modifica tablas que ya existan.
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mysql from 'mysql2/promise';
import { datosConexion } from './connectDB.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUTA_SCHEMA = path.join(__dirname, 'schema.sql');

const nombre = process.env.MYSQLDATABASE;
if (!nombre || !/^[A-Za-z0-9_]+$/.test(nombre)) {
  console.error('❌ Define MYSQLDATABASE (solo letras, números y _).');
  process.exit(1);
}

// schema.sql usa el nombre histórico infraexpert_db: se cambia por MYSQLDATABASE
const schema = fs.readFileSync(RUTA_SCHEMA, 'utf8')
  .replace(/CREATE DATABASE IF NOT EXISTS infraexpert_db/g, `CREATE DATABASE IF NOT EXISTS \`${nombre}\``)
  .replace(/USE infraexpert_db;/g, `USE \`${nombre}\`;`);

const conexion = await mysql.createConnection({ ...datosConexion(), multipleStatements: true });
try {
  console.log(`🗄️  Creando tablas en ${nombre} (${process.env.MYSQLHOST})...`);
  await conexion.query(schema);
  const [tablas] = await conexion.query(
    'SELECT TABLE_NAME AS t FROM information_schema.tables WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME',
    [nombre]
  );
  console.log(`✅ ${tablas.length} tablas: ${tablas.map((x) => x.t).join(', ')}`);
} catch (error) {
  console.error('❌ Error creando el schema:', error.message);
  process.exitCode = 1;
} finally {
  await conexion.end();
  // connectDB.js abre un pool al importarse: cerrarlo para que el proceso termine
  const { pool } = await import('./connectDB.js');
  await pool.end();
}
