import express from "express";
import rateLimit from "express-rate-limit";
import {
    cargarCotizacion,
    crearCotizacion,
    obtenerCotizaciones,
    obtenerCotizacion,
    actualizarCotizacion,
    enviarCotizacion,
    aprobarCotizacion,
    rechazarCotizacion,
    descargarPdfCotizacion,
    eliminarCotizacion,
    cargarCotizacionPublica,
    obtenerCotizacionPublica,
    aprobarCotizacionPublica,
    rechazarCotizacionPublica
} from "../controllers/cotizacionController.js";
import { crearSolicitud, obtenerSolicitudes, descartarSolicitud } from "../controllers/solicitudCotizacionController.js";
import { verificarToken, verificarRol } from "../middlewares/verificarToken.js";
import { filtrarPlantasPorRol } from "../middlewares/verificarPlantaRol.js";
import { idempotencia } from "../middlewares/idempotencia.js";

const router = express.Router();
const esProduccion = process.env.NODE_ENV === 'production';

// ==================== LINK PÚBLICO (sin login) ====================
// Se declaran antes de verificarToken. El token del correo es aleatorio (32 bytes)
// y en la BD solo está su hash. Rate limit propio por IP.
const limitadorPublico = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: esProduccion ? 30 : 300,
    message: { success: false, message: 'Demasiadas solicitudes. Intenta nuevamente en 15 minutos.' },
    standardHeaders: true,
    legacyHeaders: false
});

router.get("/publica/:token", limitadorPublico, cargarCotizacionPublica, obtenerCotizacionPublica);
router.get("/publica/:token/pdf", limitadorPublico, cargarCotizacionPublica, descargarPdfCotizacion);
router.post("/publica/:token/aprobar", limitadorPublico, cargarCotizacionPublica, aprobarCotizacionPublica);
router.post("/publica/:token/rechazar", limitadorPublico, cargarCotizacionPublica, rechazarCotizacionPublica);

// ==================== RUTAS CON LOGIN ====================
// Admin: solo de sus plantas. Cliente: solo las suyas. Técnico: solo lectura de las
// de sus plantas ya enviadas (para saber qué trabajo viene); no crea, envía ni responde.
router.use(verificarToken);

const admin = [verificarRol(['admin']), filtrarPlantasPorRol()];
const adminOCliente = [verificarRol(['admin', 'cliente']), filtrarPlantasPorRol()];
const lectura = [verificarRol(['admin', 'cliente', 'tecnico']), filtrarPlantasPorRol()];

// Solicitudes del cliente (antes de /:id para que "solicitudes" no se tome como id)
router.post("/solicitudes", verificarRol(["cliente"]), filtrarPlantasPorRol(), idempotencia(), crearSolicitud);
router.get("/solicitudes", ...adminOCliente, obtenerSolicitudes);
router.post("/solicitudes/:id/descartar", ...admin, descartarSolicitud);

router.get("/", ...lectura, obtenerCotizaciones);
router.post("/", ...admin, crearCotizacion);

router.get("/:id", ...lectura, cargarCotizacion, obtenerCotizacion);
router.get("/:id/pdf", ...lectura, cargarCotizacion, descargarPdfCotizacion);
router.post("/:id/aprobar", ...adminOCliente, cargarCotizacion, aprobarCotizacion);
router.post("/:id/rechazar", ...adminOCliente, cargarCotizacion, rechazarCotizacion);

router.put("/:id", ...admin, cargarCotizacion, actualizarCotizacion);
router.post("/:id/enviar", ...admin, cargarCotizacion, enviarCotizacion);
router.delete("/:id", ...admin, cargarCotizacion, eliminarCotizacion);

export default router;
