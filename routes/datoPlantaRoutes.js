import express from "express";
import {
    crearDato,
    obtenerDatosPlanta,
    obtenerDatosRangoFechas,
    obtenerUltimosDatos
} from "../controllers/datoPlantaController.js";
import { verificarToken, verificarRol } from "../middlewares/verificarToken.js";
import { filtrarPlantasPorRol, exigirAccesoPlanta } from "../middlewares/verificarPlantaRol.js";
import { idempotencia } from "../middlewares/idempotencia.js";

const router = express.Router();

// Todas las rutas requieren autenticación
router.use(verificarToken);

// Rutas para crear datos (sistemas automáticos o técnicos): solo en plantas asignadas
router.post("/",
    verificarRol(['admin', 'tecnico']),
    filtrarPlantasPorRol(),
    exigirAccesoPlanta('body.plantId'),
    idempotencia(),
    crearDato
);

// Rutas para consultar datos (solo plantas asignadas)
router.get("/planta/:plantId", filtrarPlantasPorRol(), exigirAccesoPlanta('params.plantId'), obtenerDatosPlanta);
router.get("/planta/:plantId/rango", filtrarPlantasPorRol(), exigirAccesoPlanta('params.plantId'), obtenerDatosRangoFechas);
router.get("/ultimos", filtrarPlantasPorRol(), obtenerUltimosDatos);

export default router;
