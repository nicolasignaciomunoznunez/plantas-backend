import { DatoPlanta } from "../models/datoPlantaModel.js";

const SENSORES = ['nivelLocal', 'presion', 'turbidez', 'cloro', 'energia'];
const esFechaValida = (valor) => !isNaN(new Date(valor).getTime());
import { logger } from "../utils/logger.js";

export const crearDato = async (req, res) => {
    try {
        const { plantId, nivelLocal, presion, turbidez, cloro, energia, timestamp } = req.body;

        if (!plantId) {
            return res.status(400).json({
                success: false,
                message: "plantId es requerido"
            });
        }

        // Sensores: número o ausente (null). Al menos uno debe venir.
        const lecturas = {};
        for (const [sensor, valor] of Object.entries({ nivelLocal, presion, turbidez, cloro, energia })) {
            if (valor === undefined || valor === null || valor === '') {
                lecturas[sensor] = null;
                continue;
            }
            const numero = Number(valor);
            if (typeof valor === 'boolean' || !Number.isFinite(numero)) {
                return res.status(400).json({
                    success: false,
                    message: `${sensor} debe ser un número`
                });
            }
            lecturas[sensor] = numero;
        }
        if (SENSORES.every((s) => lecturas[s] === null)) {
            return res.status(400).json({
                success: false,
                message: `Indica al menos un sensor: ${SENSORES.join(', ')}`
            });
        }
        if (timestamp && !esFechaValida(timestamp)) {
            return res.status(400).json({
                success: false,
                message: "timestamp inválido"
            });
        }

        const nuevoDato = await DatoPlanta.crear({
            plantId,
            ...lecturas,
            timestamp
        });

        res.status(201).json({
            success: true,
            message: "Dato registrado correctamente",
            dato: nuevoDato
        });
    } catch (error) {
        logger.log("Error al crear dato:", error);
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

export const obtenerDatosPlanta = async (req, res) => {
    try {
        const { plantId } = req.params;
        const { limite = 100, pagina = 1 } = req.query;

        logger.log('🔍 Parámetros recibidos en controlador:', {
            plantId,
            plantIdType: typeof plantId,
            limite,
            limiteType: typeof limite,
            pagina,
            paginaType: typeof pagina
        });

        // CONVERTIR plantId también a número
        const datos = await DatoPlanta.obtenerPorPlanta(
            parseInt(plantId),  // ← Agregar parseInt aquí
            parseInt(limite), 
            parseInt(pagina)
        );

        res.status(200).json({
            success: true,
            datos,
            paginacion: {
                limite: parseInt(limite),
                pagina: parseInt(pagina)
            }
        });
    } catch (error) {
        logger.log("Error al obtener datos de planta:", error);
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

export const obtenerDatosRangoFechas = async (req, res) => {
    try {
        const { plantId } = req.params;
        const { fechaInicio, fechaFin } = req.query;

        if (!fechaInicio || !fechaFin) {
            return res.status(400).json({
                success: false,
                message: "fechaInicio y fechaFin son requeridos"
            });
        }
        if (!esFechaValida(fechaInicio) || !esFechaValida(fechaFin)) {
            return res.status(400).json({
                success: false,
                message: "fechaInicio y fechaFin deben ser fechas válidas (AAAA-MM-DD)"
            });
        }

        const datos = await DatoPlanta.obtenerPorRangoFechas(plantId, fechaInicio, fechaFin);

        res.status(200).json({
            success: true,
            datos
        });
    } catch (error) {
        logger.log("Error al obtener datos por rango de fechas:", error);
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

export const obtenerUltimosDatos = async (req, res) => {
    try {
        const datos = await DatoPlanta.obtenerUltimosDatos(req.filtrosPlanta || {});

        res.status(200).json({
            success: true,
            datos
        });
    } catch (error) {
        logger.log("Error al obtener últimos datos:", error);
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};