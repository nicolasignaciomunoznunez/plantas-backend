// BD de pruebas: se recrea desde db/schema.sql al inicio de cada archivo de test.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import mysql from "mysql2/promise";
import bcryptjs from "bcryptjs";
import { pool } from "../../db/connectDB.js";
import { generarToken } from "../../utils/generarTokenYEstablecerCookie.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUTA_SCHEMA = path.join(__dirname, "../../db/schema.sql");

export const PASSWORD = "Password123!";
let hashPassword;

const nombreBD = () => {
  const nombre = process.env.MYSQLDATABASE;
  // Doble seguro: nunca tocar una BD que no sea de pruebas
  if (!nombre || !/_test$/.test(nombre)) {
    throw new Error(`BD de pruebas inválida: ${nombre}`);
  }
  return nombre;
};

// Borra y recrea la BD de pruebas con el schema actual
export const prepararBD = async () => {
  const nombre = nombreBD();
  const schema = fs.readFileSync(RUTA_SCHEMA, "utf8")
    .replace(/CREATE DATABASE IF NOT EXISTS infraexpert_db/g, `CREATE DATABASE IF NOT EXISTS \`${nombre}\``)
    .replace(/USE infraexpert_db;/g, `USE \`${nombre}\`;`);

  const conexion = await mysql.createConnection({
    host: process.env.MYSQLHOST,
    port: Number(process.env.MYSQLPORT),
    user: process.env.MYSQLUSER,
    password: process.env.MYSQLPASSWORD,
    multipleStatements: true
  });
  try {
    await conexion.query(`DROP DATABASE IF EXISTS \`${nombre}\``);
    await conexion.query(schema);
  } finally {
    await conexion.end();
  }
  hashPassword ??= await bcryptjs.hash(PASSWORD, 4);
};

export const cerrarBD = () => pool.end();

let contador = 0;

// Inserta un usuario directamente y devuelve { id, email, rol, token }
export const crearUsuario = async (rol = "cliente", { verificado = true, email } = {}) => {
  contador += 1;
  const correo = email || `${rol}${contador}-${Date.now()}@pruebas.test`;
  const [r] = await pool.execute(
    `INSERT INTO users (nombre, email, password_hash, rol, isVerified) VALUES (?, ?, ?, ?, ?)`,
    [`Usuario ${rol} ${contador}`, correo, hashPassword, rol, verificado]
  );
  return { id: r.insertId, email: correo, rol, token: generarToken(r.insertId) };
};

export const crearPlanta = async (nombre = "Planta") => {
  const [r] = await pool.execute(
    `INSERT INTO plants (nombre, ubicacion) VALUES (?, ?)`,
    [nombre, "Ubicación de prueba"]
  );
  return r.insertId;
};

export const asignarPlanta = (usuarioId, plantaId) =>
  pool.execute(`INSERT INTO usuario_plantas (usuario_id, planta_id) VALUES (?, ?)`, [usuarioId, plantaId]);

export const crearIncidencia = async (plantId, userId, titulo = "Incidencia de prueba") => {
  const [r] = await pool.execute(
    `INSERT INTO incidencias (plantId, userId, titulo, descripcion) VALUES (?, ?, ?, ?)`,
    [plantId, userId, titulo, "Descripción"]
  );
  return r.insertId;
};

export const crearMantenimiento = async (plantId, userId) => {
  const [r] = await pool.execute(
    `INSERT INTO mantenimientos (plantId, userId, tipo, descripcion, fechaProgramada) VALUES (?, ?, 'preventivo', ?, NOW())`,
    [plantId, userId, "Mantenimiento de prueba"]
  );
  return r.insertId;
};

export const consultar = async (sql, params = []) => {
  const [filas] = await pool.execute(sql, params);
  return filas;
};
