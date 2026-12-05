
import mysql from 'mysql2/promise';
import { logger } from "../utils/logger.js";

const dbConfig = {
    host: process.env.MYSQLHOST || 'localhost',
    port: parseInt(process.env.MYSQLPORT || '3306'),
    user: process.env.MYSQLUSER || 'root',
    password: process.env.MYSQLPASSWORD || '',
    database: process.env.MYSQLDATABASE || 'infraexpertdb',
    charset: 'utf8mb4',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
};

logger.log('🔧 CONFIGURACIÓN RAILWAY MYSQL:');
logger.log('   Host:', dbConfig.host);
logger.log('   Database:', dbConfig.database);
logger.log('   User:', dbConfig.user);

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