import express from "express";
import {
    crearPlanta,
    obtenerPlanta,
    obtenerPlantas,
    obtenerPlantasCliente,
    actualizarPlanta,
    eliminarPlanta,
    asignarPlantaUsuario,
    obtenerPlantasUsuario,
    // ✅ NUEVOS CONTROLADORES
    obtenerPlantaCompleta,
    asignarMultiplesTecnicos,
    asignarMultiplesClientes,
    obtenerPlantasCompletas
} from "../controllers/plantaController.js";
import { verificarToken, verificarRol } from "../middlewares/verificarToken.js";
import { 
    filtrarPlantasPorRol,
    exigirAccesoPlanta,
    prevenirCreacionPlantas 
} from "../middlewares/verificarPlantaRol.js";
import { obtenerTecnicosPlanta } from "../controllers/asignacionController.js";

const router = express.Router();

// Todas las rutas requieren autenticación
router.use(verificarToken);

// ==================== RUTAS GENERALES DE PLANTAS ====================
router.get("/", filtrarPlantasPorRol(), obtenerPlantas);
router.get("/:id", filtrarPlantasPorRol(), obtenerPlanta);
// El cliente consulta sus propias plantas (formulario de incidencias); el controlador rechaza ids ajenos
router.get("/cliente/:clienteId", verificarRol(['superadmin', 'admin', 'cliente']), filtrarPlantasPorRol(), obtenerPlantasCliente);

// ==================== RUTAS DE GESTIÓN ====================
// ✅ CORREGIDO: Solo superadmin puede crear plantas
router.post("/", prevenirCreacionPlantas(), crearPlanta);

// ✅ CORREGIDO: Solo superadmin y admin pueden actualizar/eliminar
router.put("/:id", verificarRol(['superadmin', 'admin']), filtrarPlantasPorRol(), exigirAccesoPlanta('params.id'), actualizarPlanta);
// Eliminar una planta borra en cascada todo su historial: solo superadmin
router.delete("/:id", verificarRol(['superadmin']), eliminarPlanta);

// ==================== RUTAS DE ASIGNACIÓN ====================
router.post('/asignar', verificarRol(['superadmin', 'admin']), filtrarPlantasPorRol(), exigirAccesoPlanta('body.plantaId'), asignarPlantaUsuario);
router.get('/usuario/:usuarioId', verificarRol(['superadmin', 'admin']), filtrarPlantasPorRol(), obtenerPlantasUsuario);

// ==================== RUTAS MUCHOS-A-MUCHOS ====================
// Obtener planta completa con técnicos y clientes
router.get('/:id/completa', filtrarPlantasPorRol(), obtenerPlantaCompleta);

// Asignar múltiples técnicos a una planta
// Técnicos que se pueden asignar a incidencias y mantenimientos de la planta
router.get('/:id/tecnicos', verificarRol(['superadmin', 'admin']), filtrarPlantasPorRol(), exigirAccesoPlanta('params.id'), obtenerTecnicosPlanta);

router.post('/:id/asignar-tecnicos', verificarRol(['superadmin', 'admin']), filtrarPlantasPorRol(), exigirAccesoPlanta('params.id'), asignarMultiplesTecnicos);

// Asignar múltiples clientes a una planta  
router.post('/:id/asignar-clientes', verificarRol(['superadmin', 'admin']), filtrarPlantasPorRol(), exigirAccesoPlanta('params.id'), asignarMultiplesClientes);

// Obtener todas las plantas con relaciones completas (solo superadmin)
router.get('/completas/completas', verificarRol(['superadmin']), obtenerPlantasCompletas);

export default router;