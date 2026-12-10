import express from "express";
import { registrarDispositivo, eliminarDispositivo } from "../controllers/notificacionController.js";
import { verificarToken } from "../middlewares/verificarToken.js";

const router = express.Router();

// Cualquier usuario autenticado registra los teléfonos de su propia cuenta.
// No hay datos de planta: no pasa por filtrarPlantasPorRol.
router.use(verificarToken);

router.post("/dispositivos", registrarDispositivo);
router.delete("/dispositivos/:token", eliminarDispositivo);

export default router;
