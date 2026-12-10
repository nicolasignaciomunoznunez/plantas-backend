import express from "express";
import {
    crearMantenimiento,
    obtenerMantenimiento,
    obtenerMantenimientos,
    obtenerMantenimientosPlanta,
    obtenerMantenimientosTecnico,
    actualizarMantenimiento,
    cambiarEstadoMantenimiento,
    agregarItemChecklist,
    actualizarItemChecklist,
    eliminarMantenimiento,
    subirFotos,
    agregarMateriales,
    obtenerMantenimientoCompleto,
    iniciarMantenimiento,
    completarMantenimiento,
    obtenerFoto,
    eliminarFoto,
    eliminarMaterial,
    generarReportePDF,
    obtenerMantenimientosResumen
} from "../controllers/mantenimientoController.js";
import { verificarToken, verificarRol } from "../middlewares/verificarToken.js";
import { filtrarPlantasPorRol, exigirAccesoPlanta, exigirAccesoRecurso } from "../middlewares/verificarPlantaRol.js";
import { idempotencia } from "../middlewares/idempotencia.js";
import { asignarTecnico } from "../controllers/asignacionController.js";
import { uploadMantenimientos, conErroresDeSubida } from "../middlewares/upload.js";
import { limitarPdfConFotos } from "../middlewares/limitesPdf.js";

const router = express.Router();

// Todas las rutas requieren autenticación
router.use(verificarToken);

// ==================== RUTAS DE CONSULTA ====================
router.get("/", 
    filtrarPlantasPorRol(), // ✅ Filtra por plantas del usuario
    obtenerMantenimientos
);

router.get("/resumen/dashboard", 
    filtrarPlantasPorRol(), // ✅ Filtra resumen por plantas del usuario
    obtenerMantenimientosResumen
);

router.get("/:id", 
    filtrarPlantasPorRol(), // ✅ Verifica acceso al mantenimiento
    exigirAccesoRecurso('mantenimiento'),
    obtenerMantenimiento
);

router.get("/:id/completo", 
    filtrarPlantasPorRol(), // ✅ Verifica acceso al mantenimiento
    exigirAccesoRecurso('mantenimiento'),
    obtenerMantenimientoCompleto
);

router.get("/planta/:plantId", 
    filtrarPlantasPorRol(), // ✅ Filtra por plantas del usuario
    exigirAccesoPlanta('params.plantId'),
    obtenerMantenimientosPlanta
);

router.get("/tecnico/:userId", 
    filtrarPlantasPorRol(), // ✅ Filtra por plantas del usuario
    obtenerMantenimientosTecnico
);

// ==================== RUTAS PARA FOTOS Y ARCHIVOS ====================
router.post("/:id/fotos", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(), // ✅ Verifica que sea de su planta
    exigirAccesoRecurso('mantenimiento'),
    idempotencia(),
    conErroresDeSubida(uploadMantenimientos.array('fotos', 10)),
    subirFotos
);

// Bytes de una foto (el JSON de /completo solo trae su url)
router.get("/:id/fotos/:fotoId", 
    filtrarPlantasPorRol(), // ✅ Verifica acceso al mantenimiento
    exigirAccesoRecurso('mantenimiento'),
    obtenerFoto
);

router.delete("/:id/fotos/:fotoId", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(), // ✅ Verifica que sea de su planta
    exigirAccesoRecurso('mantenimiento'),
    eliminarFoto
);

// ==================== RUTAS PARA MATERIALES ====================
router.post("/:id/materiales", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(), // ✅ Verifica que sea de su planta
    exigirAccesoRecurso('mantenimiento'),
    idempotencia(),
    agregarMateriales
);

router.delete("/:id/materiales/:materialId", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(), // ✅ Verifica que sea de su planta
    exigirAccesoRecurso('mantenimiento'),
    eliminarMaterial
);

// ==================== RUTAS PARA GESTIÓN DE MANTENIMIENTO ====================
router.post("/", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(), // ✅ Para validar la plantaId del body
    exigirAccesoPlanta('body.plantId'),
    idempotencia(),
    crearMantenimiento
);

router.post("/:id/iniciar", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(), // ✅ Verifica que sea de su planta
    exigirAccesoRecurso('mantenimiento'),
    iniciarMantenimiento
);

router.post("/:id/completar", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(), // ✅ Verifica que sea de su planta
    exigirAccesoRecurso('mantenimiento'),
    idempotencia(),
    conErroresDeSubida(uploadMantenimientos.array('fotos', 10)), 
    completarMantenimiento
);

// ==================== RUTAS PARA ACTUALIZACIÓN ====================
router.put("/:id", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(), // ✅ Verifica que sea de su planta
    exigirAccesoRecurso('mantenimiento'),
    actualizarMantenimiento
);

router.patch("/:id/estado", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(), // ✅ Verifica que sea de su planta
    exigirAccesoRecurso('mantenimiento'),
    cambiarEstadoMantenimiento
);

// Técnico asignado ({ tecnicoId } o null): solo admin
router.patch("/:id/tecnico",
    verificarRol(['admin']),
    filtrarPlantasPorRol(),
    exigirAccesoRecurso('mantenimiento'),
    asignarTecnico('mantenimiento')
);

// ==================== RUTAS PARA CHECKLIST ====================
router.post("/:id/checklist", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(), // ✅ Verifica que sea de su planta
    exigirAccesoRecurso('mantenimiento'),
    idempotencia(),
    agregarItemChecklist
);

router.put("/checklist/:itemId", 
    verificarRol(['admin', 'tecnico']), 
    filtrarPlantasPorRol(), // ✅ Verifica que sea de su planta
    exigirAccesoRecurso('checklist', 'itemId'),
    actualizarItemChecklist
);

// ==================== RUTA PARA REPORTE PDF ====================
router.get("/:id/reporte-pdf", 
    filtrarPlantasPorRol(), // ✅ Verifica acceso al mantenimiento
    exigirAccesoRecurso('mantenimiento'),
    limitarPdfConFotos,
    generarReportePDF
);

// ==================== RUTA PARA ELIMINAR ====================
router.delete("/:id", 
    verificarRol(['admin']), 
    filtrarPlantasPorRol(), // ✅ Verifica que sea de su planta
    exigirAccesoRecurso('mantenimiento'),
    eliminarMantenimiento
);

export default router;