// Punto de entrada: arranca el servidor HTTP. La app Express vive en app.js
// (así los tests la importan sin abrir un puerto).
import app from "./app.js";
import { testConnection } from "./db/connectDB.js";
import EmailService from "./services/BrevoService.js";
import { logger } from "./utils/logger.js";
import { allowedOrigins } from "./config/cors.js";

const PORT = process.env.PORT || 8080;

// ==================== INICIAR SERVIDOR ====================
app.listen(PORT, '0.0.0.0', async () => {
  logger.log("==========================================");
  logger.log(`🚀 SERVIDOR INICIADO EN PUERTO: ${PORT}`);
  logger.log(`🌍 Ambiente: ${process.env.NODE_ENV}`);
  logger.log(`🔗 URL: http://localhost:${PORT}`);
  logger.log(`🌐 Externa: https://infraexpert.cl`);
  logger.log(`🎯 Frontend: https://infraexpert.vercel.app`);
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