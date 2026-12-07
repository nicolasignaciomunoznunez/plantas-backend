import { SolicitudCotizacion } from "../models/solicitudCotizacionModel.js";
import { puedeAccederPlanta } from "../middlewares/verificarPlantaRol.js";
import { avisarSolicitudCotizacion } from "../services/notificaciones.js";
import { validarEnum } from "../utils/validacion.js";
import { logger } from "../utils/logger.js";

export const ESTADOS_SOLICITUD = ['pendiente', 'cotizada', 'descartada'];
const MAX_PENDIENTES_POR_CLIENTE = 10;

const texto = (valor) => (typeof valor === 'string' ? valor.trim() : '');

// El cliente pide una cotización para una de sus plantas
export const crearSolicitud = async (req, res) => {
    try {
        const plantId = Number(req.body?.plantId);
        const titulo = texto(req.body?.titulo);
        const descripcion = texto(req.body?.descripcion);

        if (!Number.isInteger(plantId) || plantId <= 0) {
            return res.status(400).json({ success: false, message: "Selecciona la planta o sitio" });
        }
        if (!titulo) return res.status(400).json({ success: false, message: "Indica qué trabajo necesitas" });
        if (titulo.length > 500) return res.status(400).json({ success: false, message: "El título no puede superar 500 caracteres" });
        if (!descripcion) return res.status(400).json({ success: false, message: "Describe el trabajo que necesitas" });
        if (descripcion.length > 5000) return res.status(400).json({ success: false, message: "La descripción no puede superar 5000 caracteres" });
        if (!(await puedeAccederPlanta(req, plantId))) {
            return res.status(403).json({ success: false, message: "No tienes acceso a esta planta" });
        }
        if (await SolicitudCotizacion.contarPendientesDeCliente(req.usuarioId) >= MAX_PENDIENTES_POR_CLIENTE) {
            return res.status(429).json({
                success: false,
                message: "Tienes muchas solicitudes pendientes. Espera a que te respondamos antes de enviar otra."
            });
        }

        const solicitud = await SolicitudCotizacion.crear({ plantId, clienteId: req.usuarioId, titulo, descripcion });
        avisarSolicitudCotizacion(solicitud);
        logger.log(`✅ [SOLICITUD COTIZACIÓN] ${solicitud.id} creada por cliente ${req.usuarioId}`);
        res.status(201).json({
            success: true,
            message: "Solicitud enviada. Te avisaremos por correo cuando tengamos tu cotización.",
            solicitud
        });
    } catch (error) {
        console.error("❌ Error creando solicitud de cotización:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// Admin: solicitudes de sus plantas. Cliente: solo las suyas.
export const obtenerSolicitudes = async (req, res) => {
    try {
        const { estado } = req.query;
        if (estado) {
            const error = validarEnum(estado, ESTADOS_SOLICITUD, 'estado');
            if (error) return res.status(400).json({ success: false, message: error });
        }
        const filtros = { estado };
        if (req.usuario?.rol === 'cliente') filtros.clienteId = req.usuarioId;
        else filtros.plantaIds = req.filtrosPlanta?.plantaIds;

        const solicitudes = await SolicitudCotizacion.obtenerTodas(100, filtros);
        res.json({ success: true, message: "Solicitudes obtenidas", solicitudes });
    } catch (error) {
        console.error("❌ Error obteniendo solicitudes de cotización:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// Admin: descarta una solicitud pendiente (p. ej. trabajo que no se hace)
export const descartarSolicitud = async (req, res) => {
    try {
        const solicitud = await SolicitudCotizacion.buscarPorId(Number(req.params.id) || 0);
        if (!solicitud) return res.status(404).json({ success: false, message: "Solicitud no encontrada" });
        if (!(await puedeAccederPlanta(req, solicitud.plantId))) {
            return res.status(403).json({ success: false, message: "No tienes acceso a la planta de esta solicitud" });
        }
        const motivo = texto(req.body?.motivo) || null;
        if (motivo && motivo.length > 2000) {
            return res.status(400).json({ success: false, message: "El motivo no puede superar 2000 caracteres" });
        }

        const ok = await SolicitudCotizacion.atender(solicitud.id, {
            estado: 'descartada', motivoDescarte: motivo, atendidaPor: req.usuarioId
        });
        if (!ok) return res.status(409).json({ success: false, message: "La solicitud ya fue atendida" });

        res.json({ success: true, message: "Solicitud descartada", solicitud: await SolicitudCotizacion.buscarPorId(solicitud.id) });
    } catch (error) {
        console.error("❌ Error descartando solicitud de cotización:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};
