// Se carga con `node --import ./tests/preparar.js` ANTES que la app:
// fija un entorno de prueba aislado. Nunca apunta a la BD real.
import dotenv from "dotenv";

// Credenciales del MySQL local desde .env (si existe); se pueden sobrescribir con TEST_MYSQL*
dotenv.config({ quiet: true });

const nombreBD = process.env.TEST_MYSQLDATABASE || "infraexpertdb_test";
if (!/_test$/.test(nombreBD)) {
  console.error(`❌ La BD de pruebas debe terminar en "_test" (recibido: ${nombreBD}). Abortando.`);
  process.exit(1);
}

process.env.NODE_ENV = "test";
process.env.MYSQLHOST = process.env.TEST_MYSQLHOST || process.env.MYSQLHOST || "localhost";
process.env.MYSQLPORT = process.env.TEST_MYSQLPORT || process.env.MYSQLPORT || "3306";
process.env.MYSQLUSER = process.env.TEST_MYSQLUSER || process.env.MYSQLUSER || "root";
process.env.MYSQLPASSWORD = process.env.TEST_MYSQLPASSWORD ?? process.env.MYSQLPASSWORD ?? "";
process.env.MYSQLDATABASE = nombreBD;

// Secreto propio de pruebas (no el de .env)
process.env.JWT_SECRET = "secreto-de-pruebas-solo-para-tests-0123456789abcdef";
process.env.JWT_EXPIRES_IN = "1h";
process.env.CLIENT_URL = "http://localhost:5173";

// Ningún email sale a internet: SMTP a un puerto cerrado (y los envíos se interceptan en helpers/correo.js)
process.env.EMAIL_HOST = "127.0.0.1";
process.env.EMAIL_PORT = "1";
process.env.EMAIL_USER = "pruebas@example.test";
process.env.EMAIL_APP_PASSWORD = "x";
