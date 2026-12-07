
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

const dbConfig = {
    ...datosConexion(),
    database: process.env.MYSQLDATABASE || 'infraexpertdb',
    charset: 'utf8mb4',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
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