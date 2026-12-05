// routes/authRoutes.js - VERSIÓN COMPLETA CON FILTROS DE PLANTAS
import express from "express";
import rateLimit from "express-rate-limit";
import {
    registrar,
    verificarEmail,
    reenviarCodigoVerificacion,
    iniciarSesion,
    cerrarSesion,
    olvideContraseña,
    restablecerContraseña,
    verificarAutenticacion,
    obtenerPerfil,
    actualizarPerfil,
    cambiarContraseña,
    obtenerUsuarios,
    actualizarRolUsuario
} from "../controllers/authController.js";
import { 
  verificarToken, 
  verificarTokenOpcional,
  verificarRol
} from "../middlewares/verificarToken.js";
import { 
  filtrarPlantasPorRol,
  prevenirCreacionPlantas 
} from "../middlewares/verificarPlantaRol.js";

const router = express.Router();

// ==================== RATE LIMIT DE AUTH ====================
// Más estricto que el global de /api/ (por IP). El límite de intentos por código
// (OTP_MAX_INTENTOS en utils/otp.js) protege además contra ataques desde muchas IPs.
const esProduccion = process.env.NODE_ENV === 'production';
const crearLimitador = (max, mensaje, opciones = {}) => rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: esProduccion ? max : max * 10,
  message: { success: false, message: mensaje },
  standardHeaders: true,
  legacyHeaders: false,
  ...opciones
});

// Verificación y reenvío de código, olvido y restablecimiento de contraseña
const limitadorCodigos = crearLimitador(10, 'Demasiados intentos. Espera 15 minutos antes de volver a intentarlo.');
// Login: solo cuentan los intentos fallidos
const limitadorLogin = crearLimitador(10, 'Demasiados intentos de inicio de sesión. Espera 15 minutos.', { skipSuccessfulRequests: true });
const limitadorRegistro = crearLimitador(5, 'Demasiados registros desde esta IP. Espera 15 minutos.');

// Express compara la ruta con la URL tal como llega, y los navegadores/axios
// codifican la "ñ" (contrase%C3%B1a): se registra cada ruta con ñ en ambas formas.
const conEnie = (ruta) => [ruta, encodeURI(ruta)];

// ==================== RUTAS PÚBLICAS ====================
router.post("/registrar", limitadorRegistro, registrar);
router.post("/verificar-email", limitadorCodigos, verificarEmail);
router.post("/reenviar-codigo", limitadorCodigos, reenviarCodigoVerificacion);
router.post("/iniciar-sesion", limitadorLogin, iniciarSesion);
router.post(conEnie("/olvide-contraseña"), limitadorCodigos, olvideContraseña);
router.post(conEnie("/restablecer-contraseña/:token"), limitadorCodigos, restablecerContraseña);

// ==================== RUTAS PROTEGIDAS ====================
router.get("/verificar-autenticacion", verificarTokenOpcional, verificarAutenticacion);

// Perfil de usuario (todos los autenticados)
router.get("/perfil", verificarToken, obtenerPerfil);
router.put("/perfil", verificarToken, actualizarPerfil);
router.post("/cambiar-password", verificarToken, cambiarContraseña);
router.post("/cerrar-sesion", verificarToken, cerrarSesion);

// ==================== RUTAS DE ADMINISTRACIÓN ====================
router.get('/usuarios', verificarToken, verificarRol(['superadmin', 'admin']), obtenerUsuarios);
router.put('/usuarios/:usuarioId/rol', verificarToken, verificarRol(['superadmin']), actualizarRolUsuario);

export default router;