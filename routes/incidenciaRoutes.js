import express from "express";
import {
    crearIncidencia,
    obtenerIncidencia,
    obtenerIncidencias,
    obtenerIncidenciasPlanta,
    obtenerIncidenciasEstado,
    actualizarIncidencia,
    cambiarEstadoIncidencia,
    eliminarIncidencia,
    obtenerIncidenciasResumen,
    subirFotos,
    agregarMateriales,
    completarIncidencia,
    generarReportePDF,
    obtenerIncidenciaCompleta,
    obtenerFoto,
    eliminarFoto,
    eliminarMaterial
} from "../controllers/incidenciaController.js";
import { verificarToken, verificarRol } from "../middlewares/verificarToken.js";
import { filtrarPlantasPorRol, exigirAccesoPlanta, exigirAccesoRecurso } from "../middlewares/verificarPlantaRol.js";
import { idempotencia } from "../middlewares/idempotencia.js";
import { asignarTecnico } from "../controllers/asignacionController.js";
import { 
    uploadCorsMiddleware, 
    uploadMultiple, 
    handleMulterError,
    preflightMiddleware 
} from "../middlewares/corsUpload.js";
import { logger } from "../utils/logger.js";
import { limitarPdfConFotos } from "../middlewares/limitesPdf.js";

const router = express.Router();

// Todas las rutas requieren autenticación
router.use(verificarToken);

// ==================== RUTAS DE SUBIDA DE FOTOS - ORDEN CRÍTICO ====================
// OPTIONS para preflight de fotos
router.options("/:id/fotos", uploadCorsMiddleware);

// POST para subir fotos - ESTE ORDEN ES ESENCIAL
router.post("/:id/fotos", 
    uploadCorsMiddleware,           // 1. CORS PRIMERO (configura headers)
    verificarRol(['admin', 'tecnico']), // 2. Verificar permisos
    filtrarPlantasPorRol(),         // 3. Verificar acceso a planta
    exigirAccesoRecurso('incidencia'),
    idempotencia(),                 // Reintentos de la app móvil sin duplicar fotos
    (req, res, next) => {           // 4. Multer como función middleware
        logger.log('📤 [MULTER] Procesando archivos...');
        uploadMultiple(req, res, (err) => {
            if (err) {
                logger.log('❌ [MULTER] Error:', err.message);
                return handleMulterError(err, req, res, next);
            }
            logger.log(`✅ [MULTER] Archivos procesados: ${req.files?.length || 0}`);
            next();
        });
    },
    subirFotos                      // 5. Controlador final
);

// ==================== RUTAS DE REPORTE PDF ====================
router.get("/:id/reporte-pdf", 
    filtrarPlantasPorRol(),
    exigirAccesoRecurso('incidencia'),
    limitarPdfConFotos,
    generarReportePDF
);

// Bytes de una foto (el JSON de /completa solo trae su url)
router.get("/:id/fotos/:fotoId", 
    filtrarPlantasPorRol(),
    exigirAccesoRecurso('incidencia'),
    obtenerFoto
);

router.get("/:id/completa", 
    filtrarPlantasPorRol(),
    exigirAccesoRecurso('incidencia'),
    obtenerIncidenciaCompleta
);

// ==================== RUTAS DE MATERIALES ====================
router.post("/:id/materiales", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(),
    exigirAccesoRecurso('incidencia'),
    idempotencia(),
    agregarMateriales
);

router.delete("/:id/materiales/:materialId", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(),
    exigirAccesoRecurso('incidencia'),
    eliminarMaterial
);

// ==================== RUTAS DE COMPLETAR INCIDENCIA ====================
router.put("/:id/completar", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(),
    exigirAccesoRecurso('incidencia'),
    completarIncidencia
);

// ==================== RUTAS DE ELIMINAR FOTOS ====================
router.delete("/:id/fotos/:fotoId", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(),
    exigirAccesoRecurso('incidencia'),
    eliminarFoto
);

// ==================== RUTAS CON PARÁMETROS ====================
router.get("/planta/:plantId", 
    filtrarPlantasPorRol(),
    exigirAccesoPlanta('params.plantId'),
    obtenerIncidenciasPlanta
);

router.get("/estado/:estado", 
    filtrarPlantasPorRol(),
    obtenerIncidenciasEstado
);

// ==================== RUTAS GENERALES ====================
router.get("/:id", 
    filtrarPlantasPorRol(),
    exigirAccesoRecurso('incidencia'),
    obtenerIncidencia
);

router.put("/:id", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(),
    exigirAccesoRecurso('incidencia'),
    actualizarIncidencia
);

router.patch("/:id/estado", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(),
    exigirAccesoRecurso('incidencia'),
    cambiarEstadoIncidencia
);

router.delete("/:id", 
    verificarRol(['admin']), 
    filtrarPlantasPorRol(),
    exigirAccesoRecurso('incidencia'),
    eliminarIncidencia
);

// Técnico asignado ({ tecnicoId } o null): solo admin
router.patch("/:id/tecnico",
    verificarRol(['admin']),
    filtrarPlantasPorRol(),
    exigirAccesoRecurso('incidencia'),
    asignarTecnico('incidencia')
);

// ==================== RUTAS SIN PARÁMETROS ====================
router.post("/", 
    filtrarPlantasPorRol(),
    exigirAccesoPlanta('body.plantId'),
    idempotencia(),
    crearIncidencia
);

router.get("/", 
    filtrarPlantasPorRol(),
    obtenerIncidencias
);

router.get("/resumen/dashboard", 
    filtrarPlantasPorRol(),
    obtenerIncidenciasResumen
);

// ==================== RUTAS DE PRUEBA Y DIAGNÓSTICO ====================
router.get("/test/cors", verificarRol(['superadmin']), uploadCorsMiddleware, (req, res) => {
    res.json({
        success: true,
        message: "CORS test successful",
        timestamp: new Date().toISOString(),
        origin: req.headers.origin,
        headers: {
            'access-control-allow-origin': res.get('Access-Control-Allow-Origin'),
            'access-control-allow-credentials': res.get('Access-Control-Allow-Credentials')
        }
    });
});

// Ruta para probar multer sin autenticación estricta
router.post("/test/upload", verificarRol(['superadmin']),
    uploadCorsMiddleware,
    (req, res, next) => {
        logger.log('📤 [TEST MULTER] Procesando archivos de prueba...');
        uploadMultiple(req, res, (err) => {
            if (err) {
                logger.log('❌ [TEST MULTER] Error:', err.message);
                return res.status(400).json({
                    success: false,
                    message: `Error en test: ${err.message}`
                });
            }
            logger.log(`✅ [TEST MULTER] Archivos recibidos: ${req.files?.length || 0}`);
            res.json({
                success: true,
                message: "Upload test successful",
                files: req.files?.map(f => ({
                    name: f.originalname,
                    size: f.size,
                    mimetype: f.mimetype
                })) || []
            });
        });
    }
);

// Ruta OPTIONS general para todas las demás rutas
router.options("*", preflightMiddleware);

// Manejador de errores específico para multer
router.use(handleMulterError);

export default router;