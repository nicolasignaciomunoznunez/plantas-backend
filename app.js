import 'dotenv/config';
import express from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import compression from "compression";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import jwt from "jsonwebtoken";
import { pingBD } from "./db/connectDB.js";
import EmailService from "./services/BrevoService.js";

// Importar rutas
import authRoutes from "./routes/authRoutes.js";
import plantaRoutes from "./routes/plantaRoutes.js";
import datoPlantaRoutes from "./routes/datoPlantaRoutes.js";
import incidenciaRoutes from "./routes/incidenciaRoutes.js";
import mantenimientoRoutes from "./routes/mantenimientoRoutes.js";
import reporteRoutes from "./routes/reporteRoutes.js";
import dashboardRoutes from "./routes/dashboardRoutes.js";
import { limpiarCacheDashboardTrasCambio } from "./controllers/dashboardController.js";
import cotizacionRoutes from "./routes/cotizacionRoutes.js";
import notificacionRoutes from "./routes/notificacionRoutes.js";

// ✅ NUEVO: Importar rutas de contacto
import contactRoutes from "./routes/contactRoutes.js";
import { logger } from "./utils/logger.js";
import { allowedOrigins, aplicarCabecerasCors } from "./config/cors.js";
import { limpiarArchivosTemporales } from "./utils/archivos.js";
import { autenticarYAutorizar } from "./middlewares/verificarToken.js";


const app = express();
const PORT = process.env.PORT || 8080;
const esProduccion = process.env.NODE_ENV === 'production';

// Sin JWT_SECRET no se pueden firmar ni verificar sesiones: no arrancar
if (!process.env.JWT_SECRET) {
  console.error('❌ Falta JWT_SECRET en el entorno. El servidor no arranca.');
  process.exit(1);
}
if (process.env.JWT_SECRET.length < 32) {
  console.warn('⚠️ JWT_SECRET tiene menos de 32 caracteres: usa uno largo y aleatorio.');
}

// No anunciar Express en las cabeceras
app.disable('x-powered-by');

// ==================== TRUST PROXY (IMPORTANTE PARA NGINX) ====================
// Antes de los rate limit, para que req.ip sea la IP real del cliente
// TRUST_PROXY: número de proxies delante de la app (en Render, ver
// docs/despliegue-render.md). Sin definir: el Nginx propio del servidor anterior.
const trustProxy = process.env.TRUST_PROXY;
app.set('trust proxy', trustProxy && /^\d+$/.test(trustProxy)
  ? parseInt(trustProxy, 10)
  : ['loopback', 'linklocal', 'uniquelocal', '172.26.10.94']);

// 🔧 DIAGNÓSTICO MEJORADO - AL INICIO
logger.log('🚀 ==========================================');
logger.log('🚀 INFRAEXPERT API - PRODUCCIÓN');
logger.log('🚀 ==========================================');
logger.log('📋 CONFIGURACIÓN CARGADA:');
logger.log(`   PORT: ${PORT}`);
logger.log(`   NODE_ENV: ${process.env.NODE_ENV}`);
logger.log(`   CLIENT_URL: ${process.env.CLIENT_URL}`);
logger.log(`   DB: ${process.env.MYSQLUSER}@${process.env.MYSQLHOST}`);
logger.log(`   DATABASE: ${process.env.MYSQLDATABASE}`);
logger.log(`   CONTACT_EMAIL: ${process.env.CONTACT_EMAIL || 'contactoinfraexpert@gmail.com'}`);
logger.log('🚀 ==========================================');

// ==================== CORS ====================
// Lista de orígenes y reglas en config/cors.js (una sola copia)
app.use((req, res, next) => {
  aplicarCabecerasCors(req, res);
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  next();
});

// ==================== MIDDLEWARES DE SEGURIDAD ====================
app.use(helmet({
  crossOriginResourcePolicy: false, // IMPORTANTE: Desactivar para permitir recursos cruzados
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https:"],
      scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      fontSrc: ["'self'", "https:", "data:"],
      connectSrc: [
        "'self'", 
        "https://*.infraexpert.cl",
        "http://*.infraexpert.cl",
        "wss:"
      ],
      frameSrc: ["'self'"],
      objectSrc: ["'none'"],
      mediaSrc: ["'self'"],
      formAction: ["'self'"]
    }
  },
  // HSTS solo en producción (HTTPS detrás de Nginx), sin includeSubDomains
  hsts: esProduccion ? { maxAge: 15552000, includeSubDomains: false } : false
}));

app.use(compression());
// Las fotos llegan por multipart (multer): el JSON no necesita más
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(cookieParser());

// ==================== RATE LIMITING ====================
// Rate limit más específico para contacto (para prevenir spam)
const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: 5, // Máximo 5 solicitudes por ventana
  message: { 
    success: false, 
    message: 'Demasiadas solicitudes de contacto. Por favor, espera 15 minutos antes de intentar nuevamente.' 
  },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false
});

// Límite global: por usuario si trae un token válido, por IP si no. Antes era
// solo por IP (100 / 15 min): una oficina o una red móvil comparten IP y unos
// pocos usuarios agotaban el cupo de todos.
const usuarioDelToken = (req) => {
  const auth = req.headers.authorization;
  const token = auth?.startsWith('Bearer ') ? auth.slice(7) : req.cookies?.token;
  if (!token) return null;
  try {
    return jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] }).usuarioId ?? null;
  } catch {
    return null;
  }
};

const limiteEntorno = (variable, valorProduccion) => {
  const valor = Number(process.env[variable]);
  if (valor > 0) return valor;
  return esProduccion ? valorProduccion : valorProduccion * 10;
};
const LIMITE_POR_USUARIO = limiteEntorno('RATE_LIMIT_USUARIO', 1000);
const LIMITE_POR_IP = limiteEntorno('RATE_LIMIT_IP', 300);

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  keyGenerator: (req) => {
    const usuarioId = usuarioDelToken(req);
    req.limiteUsuarioId = usuarioId;
    return usuarioId ? `usuario:${usuarioId}` : `ip:${ipKeyGenerator(req.ip)}`;
  },
  max: (req) => (req.limiteUsuarioId ? LIMITE_POR_USUARIO : LIMITE_POR_IP),
  message: { 
    success: false, 
    message: 'Demasiadas solicitudes, por favor intente después de 15 minutos' 
  },
  standardHeaders: true,
  legacyHeaders: false
});

// Aplicar rate limiting
app.use('/api/', apiLimiter);

// ==================== LOGGING MEJORADO ====================
app.use((req, res, next) => {
  logger.log(`📨 ${req.method} ${req.path} - IP: ${req.ip} - Origin: ${req.headers.origin}`);
  next();
});

// ==================== ARCHIVOS SUBIDOS ====================
// uploads/ es solo almacenamiento temporal de multer: las fotos se guardan en
// la BD (datos_imagen). No se sirve como estático (antes era público y sin
// auth) y los temporales se borran al terminar cada petición.
app.use(limpiarArchivosTemporales);

// ==================== ERRORES 5xx SIN DETALLES EN PRODUCCIÓN ====================
// Muchos controladores responden 500 con error.message (incluye detalles de
// MySQL). En producción se cambia por un mensaje genérico; el detalle queda
// en los logs del servidor.
if (esProduccion) {
  app.use((req, res, next) => {
    const jsonOriginal = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 500 && body && typeof body === 'object') {
        return jsonOriginal({
          success: false,
          message: 'Error interno del servidor. Intenta nuevamente más tarde.'
        });
      }
      return jsonOriginal(body);
    };
    next();
  });
}

// ==================== RUTAS DE LA API ====================
// Las escrituras que cambian conteos del dashboard vacían su caché al terminar bien
for (const ruta of ["/api/plantas", "/api/datos-planta", "/api/incidencias", "/api/mantenimientos", "/api/cotizaciones"]) {
  app.use(ruta, limpiarCacheDashboardTrasCambio);
}
app.use("/api/auth", authRoutes);
app.use("/api/plantas", plantaRoutes);
app.use("/api/datos-planta", datoPlantaRoutes);
app.use("/api/incidencias", incidenciaRoutes);
app.use("/api/mantenimientos", mantenimientoRoutes);
app.use("/api/reportes", reporteRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/cotizaciones", cotizacionRoutes);
app.use("/api/notificaciones", notificacionRoutes);

// ✅ NUEVO: Rutas de contacto
app.use("/api/contact", contactLimiter, contactRoutes);

// ==================== RUTAS DE DIAGNÓSTICO ====================

// Health check público: solo estado, sin detalles de infraestructura
app.get("/api/health", async (req, res) => {
  try {
    const dbStatus = await pingBD();
    res.status(dbStatus ? 200 : 503).json({
      success: !!dbStatus,
      status: dbStatus ? "healthy" : "degraded",
      timestamp: new Date().toISOString(),
      database: { connected: !!dbStatus }
    });
  } catch (error) {
    console.error("❌ Error en health check:", error.message);
    res.status(503).json({ success: false, status: "unhealthy" });
  }
});

// Configuración y estado del email: solo superadmin
app.get("/api/config", ...autenticarYAutorizar(['superadmin']), (req, res) => {
  res.json({
    success: true,
    api: {
      version: "1.0.0",
      environment: process.env.NODE_ENV,
      cors: { allowedOrigins },
      // IP con la que la API ve al cliente: sirve para comprobar TRUST_PROXY
      // (debe ser tu IP pública, no la de un proxy)
      ipCliente: req.ip
    },
    services: {
      database: {
        host: process.env.MYSQLHOST,
        database: process.env.MYSQLDATABASE
      },
      email: {
        from: process.env.EMAIL_FROM_ADDRESS,
        configured: !!(process.env.EMAIL_APP_PASSWORD && process.env.EMAIL_FROM_ADDRESS)
      }
    }
  });
});

app.get("/api/email-status", ...autenticarYAutorizar(['superadmin']), async (req, res) => {
  try {
    const smtpTest = await EmailService.testConnection();
    res.json({
      success: true,
      service: "Brevo SMTP",
      status: smtpTest ? "connected" : "disconnected"
    });
  } catch (error) {
    console.error("❌ Error verificando email service:", error.message);
    res.status(500).json({ success: false, message: "Error verificando email service" });
  }
});

// ==================== RUTA PRINCIPAL ====================
app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "🏭 API InfraExpert - Sistema de Gestión de Plantas Industriales",
    timestamp: new Date().toISOString()
  });
});

// ==================== MANEJO DE ERRORES ====================
// 404 - Ruta no encontrada
app.use('*', (req, res) => {
  res.status(404).json({
    success: false,
    message: "Ruta no encontrada"
  });
});

// Error handler global
app.use((err, req, res, next) => {
  // JSON mal formado o demasiado grande: error del cliente, no del servidor
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'JSON inválido' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, message: 'La petición es demasiado grande' });
  }

  console.error('❌ Error global:', err.message);
  console.error('❌ Stack:', err.stack);

  res.status(500).json({
    success: false,
    message: 'Error interno del servidor',
    error: process.env.NODE_ENV === 'development' ? err.message : undefined
  });
});

export default app;
