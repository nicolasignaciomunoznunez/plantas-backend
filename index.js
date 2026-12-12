// Punto de entrada: arranca el servidor HTTP. La app Express vive en app.js
// (así los tests la importan sin abrir un puerto).
import app from "./app.js";
import { testConnection } from "./db/connectDB.js";
import EmailService from "./services/BrevoService.js";
import { logger } from "./utils/logger.js";
import { allowedOrigins } from "./config/cors.js";
import { pool } from "./db/connectDB.js";

const PORT = process.env.PORT || 8080;

// ==================== INICIAR SERVIDOR ====================
const server = app.listen(PORT, '0.0.0.0', async () => {
  logger.log("==========================================");
  logger.log(`🚀 SERVIDOR INICIADO EN PUERTO: ${PORT}`);
  logger.log(`🌍 Ambiente: ${process.env.NODE_ENV}`);
  logger.log(`🔗 URL: http://localhost:${PORT}`);
  logger.log(`🌐 Externa: https://infraexpert.cl`);
  logger.log(`🎯 Frontend: ${process.env.CLIENT_URL || 'https://www.infraexpert.cl'}`);
  logger.log("==========================================");
  
  // Verificar conexiones
  try {
    const dbConnected = await testConnection();
    logger.log("🗄️  Base de datos:", dbConnected ? "✅ CONECTADA" : "❌ ERROR");
  } catch (error) {
    console.error("❌ Error conectando a DB:", error.message);
  }
  
  // ✅ NUEVO: Verificar servicio de email
  try {
    const emailTest = await EmailService.testConnection();
    logger.log("📧 Servicio de email:", emailTest ? "✅ CONECTADO" : "❌ ERROR");
    
    if (emailTest) {
      logger.log(`   📩 Contacto: ${process.env.CONTACT_EMAIL || 'contactoinfraexpert@gmail.com'}`);
    }
  } catch (error) {
    console.error("❌ Error verificando email service:", error.message);
  }
  
  logger.log("📁 Archivos estáticos: ✅ CONFIGURADOS");
  logger.log("🔒 CORS configurado para:", allowedOrigins);
  logger.log("📞 Contacto: POST /api/contact/send");
  logger.log("==========================================");
});

// ==================== RED DE SEGURIDAD ====================
// Una promesa rechazada sin catch se registra y el servidor sigue atendiendo
// (en Node ≥ 15 tumbaría el proceso).
process.on('unhandledRejection', (razon) => {
  console.error('❌ Promesa rechazada sin manejar:', razon instanceof Error ? razon.stack : razon);
});

// Un error síncrono no capturado deja el proceso en un estado desconocido:
// se registra y se sale para que Render lo reinicie limpio.
process.on('uncaughtException', (error) => {
  console.error('❌ Excepción no capturada, reiniciando:', error.stack || error);
  process.exit(1);
});

// Render manda SIGTERM al redesplegar: terminar las peticiones en curso y cerrar la BD
const apagar = (senal) => {
  logger.log(`🛑 ${senal} recibido: cerrando servidor...`);
  server.close(() => {
    pool.end().finally(() => process.exit(0));
  });
  // Si algo queda colgado, salir igual a los 10 s
  setTimeout(() => process.exit(0), 10000).unref();
};
process.on('SIGTERM', () => apagar('SIGTERM'));
process.on('SIGINT', () => apagar('SIGINT'));
