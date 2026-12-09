
import mysql from 'mysql2/promise';
import { logger } from "../utils/logger.js";

// TLS hacia MySQL: obligatorio en bases en la nube (TiDB Cloud, etc.).
// MYSQL_SSL=true activa TLS validando el certificado con las CA del sistema;
// MYSQL_SSL_CA (contenido PEM) solo hace falta si el proveedor usa una CA propia.
export const opcionesSSL = () => {
    if (process.env.MYSQL_SSL !== 'true') return undefined;
    const ssl = { minVersion: 'TLSv1.2', rejectUnauthorized: true };
    if (process.env.MYSQL_SSL_CA) ssl.ca = process.env.MYSQL_SSL_CA.replace(/\\n/g, '\n');
    return ssl;
};

// Datos de conexión comunes (los usa también db/instalar.js)
export const datosConexion = () => ({
    host: process.env.MYSQLHOST || 'localhost',
    port: parseInt(process.env.MYSQLPORT || '3306'),
    user: process.env.MYSQLUSER || 'root',
    password: process.env.MYSQLPASSWORD || '',
    ssl: opcionesSSL()
});

const entero = (variable, porDefecto) => {
    const valor = Number(process.env[variable]);
    return Number.isInteger(valor) && valor > 0 ? valor : porDefecto;
};

// Tiempo máximo de cada consulta (ms). Pasado ese tiempo mysql2 corta la
// consulta, cierra esa conexión y la petición responde error en vez de colgarse.
export const TIMEOUT_CONSULTA_MS = entero('MYSQL_TIMEOUT_MS', 20000);

const dbConfig = {
    ...datosConexion(),
    database: process.env.MYSQLDATABASE || 'infraexpertdb',
    charset: 'utf8mb4',
    waitForConnections: true,
    connectionLimit: entero('MYSQL_POOL', 10),
    // Cola acotada: si la BD se pone lenta, las peticiones que sobran fallan
    // rápido en vez de acumularse sin límite en memoria (antes 0 = infinita)
    queueLimit: entero('MYSQL_COLA', 100),
    connectTimeout: 10000,
    // Las BD serverless cierran conexiones ociosas: keep-alive y reciclar antes
    enableKeepAlive: true,
    idleTimeout: 60000
};

logger.log('🔧 CONFIGURACIÓN MYSQL:');
logger.log('   Host:', dbConfig.host);
logger.log('   Database:', dbConfig.database);
logger.log('   User:', dbConfig.user);
logger.log('   SSL:', dbConfig.ssl ? 'sí' : 'no');

const pool = mysql.createPool(dbConfig);

// Todas las consultas hechas con pool.execute/pool.query llevan el timeout
// (las de transacciones con getConnection() no: son pocas y cortas)
const conTimeout = (metodo) => (consulta, ...resto) => metodo(
    typeof consulta === 'string'
        ? { sql: consulta, timeout: TIMEOUT_CONSULTA_MS }
        : { timeout: TIMEOUT_CONSULTA_MS, ...consulta },
    ...resto
);
pool.execute = conTimeout(pool.execute.bind(pool));
pool.query = conTimeout(pool.query.bind(pool));

// Comprobación liviana para /api/health (Render la llama seguido)
export const pingBD = async () => {
    try {
        await pool.execute('SELECT 1');
        return true;
    } catch (error) {
        console.error('❌ ERROR CONEXIÓN MYSQL:', error.message);
        return false;
    }
};

export const testConnection = async () => {
    let connection;
    try {
        connection = await pool.getConnection();
        logger.log('🎉 ¡CONEXIÓN  MYSQL EXITOSA!');
        
        // Verificar tablas
        const [tables] = await connection.execute(`
            SELECT TABLE_NAME 
            FROM information_schema.tables 
            WHERE TABLE_SCHEMA = '${dbConfig.database}'
        `);
        
        logger.log('📊 Tablas migradas:', tables.length);
        tables.forEach(table => {
            logger.log(`   ✅ ${table.TABLE_NAME}`);
        });
        
        return true;
    } catch (error) {
        console.error('❌ ERROR CONEXIÓN MYSQL:', error.message);
        return false;
    } finally {
        if (connection) connection.release();
    }
};

export { pool };
export default pool;