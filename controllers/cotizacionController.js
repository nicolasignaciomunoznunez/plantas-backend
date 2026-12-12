import { Cotizacion } from "../models/cotizacionModel.js";
import { Usuario } from "../models/usuarioModel.js";
import { SolicitudCotizacion } from "../models/solicitudCotizacionModel.js";
import EmailService from "../services/BrevoService.js";
import { enviarPdfCotizacion } from "../services/pdfCotizacion.js";
import { avisarCotizacionRespondida, avisarCotizacionEnviada } from "../services/notificaciones.js";
import { puedeAccederPlanta } from "../middlewares/verificarPlantaRol.js";
import { generarTokenRestablecimiento, hashearToken } from "../utils/otp.js";
import {
    ESTADOS_COTIZACION, DESTINOS_COTIZACION, TIPOS_MANTENIMIENTO, validarEnum, validarItemsCotizacion
} from "../utils/validacion.js";
import { logger } from "../utils/logger.js";

const VALIDEZ_POR_DEFECTO = 15;
const EMAIL_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_VALIDO = /^[a-f0-9]{64}$/;

const textoOpcional = (valor) => {
    if (valor === undefined) return undefined;
    if (valor === null) return null;
    const texto = String(valor).trim();
    return texto || null;
};

// Valida y normaliza el cuerpo de crear/editar. Devuelve { error } o { datos }.
// En edición (parcial) solo se validan los campos que vienen.
const validarCuerpo = async (req, { parcial = false } = {}) => {
    const b = req.body || {};
    const datos = {};
    const viene = (campo) => !parcial || b[campo] !== undefined;

    if (viene('plantId')) {
        const plantId = Number(b.plantId);
        if (!Number.isInteger(plantId) || plantId <= 0) return { error: 'plantId es requerido' };
        if (!(await puedeAccederPlanta(req, plantId))) return { error: 'No tienes acceso a esta planta', status: 403 };
        datos.plantId = plantId;
    }

    if (viene('titulo')) {
        const titulo = textoOpcional(b.titulo);
        if (!titulo) return { error: 'El título es requerido' };
        if (titulo.length > 500) return { error: 'El título no puede superar 500 caracteres' };
        datos.titulo = titulo;
    }

    for (const campo of ['descripcion', 'condiciones']) {
        const valor = textoOpcional(b[campo]);
        if (valor !== undefined) datos[campo] = valor;
    }

    if (viene('destino')) {
        const destino = b.destino ?? 'incidencia';
        const error = validarEnum(destino, DESTINOS_COTIZACION, 'destino');
        if (error) return { error };
        datos.destino = destino;
    }
    if (b.tipoMantenimiento !== undefined && b.tipoMantenimiento !== null && b.tipoMantenimiento !== '') {
        const error = validarEnum(b.tipoMantenimiento, TIPOS_MANTENIMIENTO, 'tipoMantenimiento');
        if (error) return { error };
        datos.tipoMantenimiento = b.tipoMantenimiento;
    }
    if (datos.destino === 'mantenimiento' && !datos.tipoMantenimiento && !parcial) datos.tipoMantenimiento = 'correctivo';
    if (datos.destino === 'incidencia') datos.tipoMantenimiento = null;

    if (viene('validezDias')) {
        const dias = b.validezDias === undefined || b.validezDias === null || b.validezDias === ''
            ? VALIDEZ_POR_DEFECTO
            : Number(b.validezDias);
        if (!Number.isInteger(dias) || dias < 1 || dias > 365) return { error: 'validezDias debe ser un entero entre 1 y 365' };
        datos.validezDias = dias;
    }

    if (viene('items')) {
        const error = validarItemsCotizacion(b.items);
        if (error) return { error };
        datos.items = b.items;
    }

    // Cliente: con cuenta (clienteId, asignado a la planta) o solo nombre + email
    const tocaCliente = !parcial || b.clienteId !== undefined || b.clienteNombre !== undefined || b.clienteEmail !== undefined;
    if (tocaCliente) {
        if (b.clienteId !== undefined && b.clienteId !== null && b.clienteId !== '') {
            const cliente = await Usuario.buscarPorId(Number(b.clienteId));
            if (!cliente || cliente.rol !== 'cliente') return { error: 'El cliente indicado no existe' };
            const plantId = datos.plantId ?? req.cotizacion?.plantId;
            if (!(await Usuario.tieneAccesoAPlanta(cliente.id, plantId))) {
                return { error: 'El cliente no está asignado a esa planta' };
            }
            datos.clienteId = cliente.id;
            datos.clienteNombre = cliente.nombre;
            datos.clienteEmail = cliente.email;
        } else {
            const nombre = textoOpcional(b.clienteNombre);
            const email = textoOpcional(b.clienteEmail)?.toLowerCase();
            if (!nombre) return { error: 'Indica el cliente: clienteId o clienteNombre y clienteEmail' };
            if (!email || !EMAIL_VALIDO.test(email) || email.length > 255) return { error: 'clienteEmail no es un email válido' };
            datos.clienteId = null;
            datos.clienteNombre = nombre.slice(0, 255);
            datos.clienteEmail = email;
        }
    }

    return { datos };
};

const esCliente = (req) => req.usuario?.rol === 'cliente';
const esTecnico = (req) => req.usuario?.rol === 'tecnico';

const esDelCliente = (req, cotizacion) =>
    Number(cotizacion.clienteId) === Number(req.usuarioId) ||
    (cotizacion.clienteEmail && cotizacion.clienteEmail.toLowerCase() === String(req.usuario?.email || '').toLowerCase());

const MENSAJES_NO_RESPONDIBLE = {
    vencida: 'La cotización está vencida. Pide una nueva.',
    aprobada: 'La cotización ya fue aprobada.',
    rechazada: 'La cotización ya fue rechazada.',
    borrador: 'La cotización todavía no fue enviada.'
};

// Middleware: carga la cotización de :id en req.cotizacion y verifica acceso.
// Admin/superadmin: por planta. Técnico: por planta y ya enviadas. Cliente: solo las suyas
// y ya enviadas (404 si no).
export const cargarCotizacion = async (req, res, next) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(404).json({ success: false, message: "Cotización no encontrada" });
        }
        await Cotizacion.marcarVencidas();
        const cotizacion = await Cotizacion.buscarPorId(id);

        if (!cotizacion ||
            (esCliente(req) && (cotizacion.estado === 'borrador' || !esDelCliente(req, cotizacion))) ||
            (esTecnico(req) && cotizacion.estado === 'borrador')) {
            return res.status(404).json({ success: false, message: "Cotización no encontrada" });
        }
        if (!esCliente(req) && !(await puedeAccederPlanta(req, cotizacion.plantId))) {
            return res.status(403).json({ success: false, message: "No tienes acceso a la planta de esta cotización" });
        }
        req.cotizacion = cotizacion;
        next();
    } catch (error) {
        console.error("❌ Error cargando cotización:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

export const crearCotizacion = async (req, res) => {
    try {
        const { error, status, datos } = await validarCuerpo(req);
        if (error) return res.status(status || 400).json({ success: false, message: error });

        // Respuesta a una solicitud del cliente: debe seguir pendiente y ser de la misma planta
        const solicitudId = req.body?.solicitudId ? Number(req.body.solicitudId) : null;
        if (solicitudId) {
            const solicitud = await SolicitudCotizacion.buscarPorId(solicitudId);
            if (!solicitud) return res.status(404).json({ success: false, message: "Solicitud no encontrada" });
            if (!(await puedeAccederPlanta(req, solicitud.plantId))) {
                return res.status(403).json({ success: false, message: "No tienes acceso a la planta de esta solicitud" });
            }
            if (solicitud.estado !== "pendiente") {
                return res.status(409).json({ success: false, message: "La solicitud ya fue atendida" });
            }
            if (solicitud.plantId !== datos.plantId) {
                return res.status(400).json({ success: false, message: "La cotización debe ser de la misma planta que la solicitud" });
            }
        }

        const cotizacion = await Cotizacion.crear({ ...datos, solicitudId, creadoPor: req.usuarioId });
        logger.log(`✅ [COTIZACIÓN] ${cotizacion.numero} creada por usuario ${req.usuarioId}`);
        res.status(201).json({ success: true, message: "Cotización creada en borrador", cotizacion });
    } catch (error) {
        if (error.codigo === "SOLICITUD_ATENDIDA") {
            return res.status(409).json({ success: false, message: "La solicitud ya fue atendida" });
        }
        console.error("❌ Error creando cotización:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

export const obtenerCotizaciones = async (req, res) => {
    try {
        const { limite = 50, pagina = 1, estado, plantId } = req.query;
        if (estado) {
            const error = validarEnum(estado, ESTADOS_COTIZACION, 'estado');
            if (error) return res.status(400).json({ success: false, message: error });
        }
        await Cotizacion.marcarVencidas();

        const filtros = { estado };
        if (plantId) filtros.plantId = Number(plantId) || 0;
        if (esCliente(req)) {
            filtros.cliente = { id: req.usuarioId, email: req.usuario.email };
        } else {
            filtros.plantaIds = req.filtrosPlanta?.plantaIds;
            if (esTecnico(req)) filtros.sinBorradores = true;
        }

        const { cotizaciones, total } = await Cotizacion.obtenerTodas(limite, pagina, filtros);
        res.json({
            success: true,
            message: "Cotizaciones obtenidas",
            cotizaciones,
            paginacion: { pagina: Number(pagina) || 1, limite: Number(limite) || 50, total }
        });
    } catch (error) {
        console.error("❌ Error obteniendo cotizaciones:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

export const obtenerCotizacion = (req, res) => {
    res.json({ success: true, message: "Cotización obtenida", cotizacion: req.cotizacion });
};

export const actualizarCotizacion = async (req, res) => {
    try {
        if (req.cotizacion.estado !== 'borrador') {
            return res.status(400).json({ success: false, message: "Solo se puede editar una cotización en borrador" });
        }
        const { error, status, datos } = await validarCuerpo(req, { parcial: true });
        if (error) return res.status(status || 400).json({ success: false, message: error });

        // Cambiar de planta con un cliente con cuenta: debe seguir asignado a la nueva planta
        if (datos.plantId && datos.clienteId === undefined && req.cotizacion.clienteId &&
            !(await Usuario.tieneAccesoAPlanta(req.cotizacion.clienteId, datos.plantId))) {
            return res.status(400).json({ success: false, message: "El cliente no está asignado a esa planta" });
        }
        if (datos.destino === 'mantenimiento' && !datos.tipoMantenimiento && !req.cotizacion.tipoMantenimiento) {
            datos.tipoMantenimiento = 'correctivo';
        }

        const cotizacion = await Cotizacion.actualizar(req.cotizacion.id, datos);
        res.json({ success: true, message: "Cotización actualizada", cotizacion });
    } catch (error) {
        console.error("❌ Error actualizando cotización:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// Envía (o reenvía) la cotización: link nuevo y validez contada desde hoy.
// Reenviar invalida el link anterior.
export const enviarCotizacion = async (req, res) => {
    try {
        const { cotizacion } = req;
        if (!['borrador', 'enviada', 'vencida'].includes(cotizacion.estado)) {
            return res.status(400).json({ success: false, message: `No se puede enviar una cotización ${cotizacion.estado}` });
        }
        if (!cotizacion.items.length) {
            return res.status(400).json({ success: false, message: "La cotización no tiene ítems" });
        }

        const token = generarTokenRestablecimiento();
        await Cotizacion.marcarEnviada(cotizacion.id, hashearToken(token));
        const actualizada = await Cotizacion.buscarPorId(cotizacion.id);

        let emailEnviado = false;
        try {
            const resultado = await EmailService.sendCotizacionEmail(
                actualizada.clienteEmail, actualizada.clienteNombre, actualizada, token
            );
            emailEnviado = resultado?.success !== false;
        } catch (errorCorreo) {
            console.error("❌ Error enviando correo de cotización:", errorCorreo.message);
        }

        logger.log(`📧 [COTIZACIÓN] ${actualizada.numero} enviada a ${actualizada.clienteEmail} (correo: ${emailEnviado})`);
        avisarCotizacionEnviada(actualizada);
        res.json({
            success: true,
            message: emailEnviado
                ? "Cotización enviada al cliente"
                : "La cotización quedó enviada, pero el correo falló. Puedes reenviarla.",
            emailEnviado,
            cotizacion: actualizada
        });
    } catch (error) {
        console.error("❌ Error enviando cotización:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

const responder = async (req, res, cotizacionId, { aprobar, via }) => {
    const motivo = textoOpcional(req.body?.motivo);
    if (motivo && motivo.length > 2000) {
        res.status(400).json({ success: false, message: "El motivo no puede superar 2000 caracteres" });
        return null;
    }
    const resultado = await Cotizacion.responder(cotizacionId, {
        aprobar,
        motivoRechazo: aprobar ? null : motivo,
        respondidoPor: req.usuarioId || null,
        via,
        ip: req.ip || null
    });

    if (!resultado.ok) {
        res.status(409).json({
            success: false,
            message: MENSAJES_NO_RESPONDIBLE[resultado.motivo] || "La cotización no se puede responder",
            estado: resultado.motivo
        });
        return null;
    }

    avisarCotizacionRespondida(resultado.cotizacion, req.usuarioId || null);
    logger.log(`✅ [COTIZACIÓN] ${resultado.cotizacion.numero} ${resultado.cotizacion.estado} vía ${via}`);
    return resultado.cotizacion;
};

// El cliente (o el admin, p. ej. si el cliente aprobó por teléfono) aprueba desde la app
export const aprobarCotizacion = async (req, res) => {
    try {
        const cotizacion = await responder(req, res, req.cotizacion.id, { aprobar: true, via: 'app' });
        if (!cotizacion) return;
        res.json({ success: true, message: "Cotización aprobada. Se creó el trabajo.", cotizacion });
    } catch (error) {
        console.error("❌ Error aprobando cotización:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

export const rechazarCotizacion = async (req, res) => {
    try {
        const cotizacion = await responder(req, res, req.cotizacion.id, { aprobar: false, via: 'app' });
        if (!cotizacion) return;
        res.json({ success: true, message: "Cotización rechazada", cotizacion });
    } catch (error) {
        console.error("❌ Error rechazando cotización:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

export const descargarPdfCotizacion = (req, res) => {
    try {
        enviarPdfCotizacion(res, req.cotizacion);
    } catch (error) {
        console.error("❌ Error generando PDF de cotización:", error);
        if (!res.headersSent) res.status(500).json({ success: false, message: error.message });
    }
};

export const eliminarCotizacion = async (req, res) => {
    try {
        if (req.cotizacion.estado === 'aprobada') {
            return res.status(400).json({ success: false, message: "No se puede eliminar una cotización aprobada" });
        }
        await Cotizacion.eliminar(req.cotizacion.id);
        res.json({ success: true, message: "Cotización eliminada" });
    } catch (error) {
        console.error("❌ Error eliminando cotización:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// ==================== LINK PÚBLICO (sin login) ====================

// Middleware: busca la cotización por el hash del token del link
export const cargarCotizacionPublica = async (req, res, next) => {
    try {
        const token = String(req.params.token || '');
        if (!TOKEN_VALIDO.test(token)) {
            return res.status(404).json({ success: false, message: "El link no es válido o fue reemplazado por uno nuevo" });
        }
        await Cotizacion.marcarVencidas();
        const cotizacion = await Cotizacion.buscarPorTokenHash(hashearToken(token));
        if (!cotizacion) {
            return res.status(404).json({ success: false, message: "El link no es válido o fue reemplazado por uno nuevo" });
        }
        req.cotizacion = cotizacion;
        next();
    } catch (error) {
        console.error("❌ Error cargando cotización pública:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

export const obtenerCotizacionPublica = (req, res) => {
    res.json({ success: true, message: "Cotización obtenida", cotizacion: req.cotizacion.vistaPublica() });
};

export const aprobarCotizacionPublica = async (req, res) => {
    try {
        const cotizacion = await responder(req, res, req.cotizacion.id, { aprobar: true, via: 'link' });
        if (!cotizacion) return;
        res.json({ success: true, message: "¡Gracias! Cotización aprobada.", cotizacion: cotizacion.vistaPublica() });
    } catch (error) {
        console.error("❌ Error aprobando cotización pública:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

export const rechazarCotizacionPublica = async (req, res) => {
    try {
        const cotizacion = await responder(req, res, req.cotizacion.id, { aprobar: false, via: 'link' });
        if (!cotizacion) return;
        res.json({ success: true, message: "Cotización rechazada. Gracias por responder.", cotizacion: cotizacion.vistaPublica() });
    } catch (error) {
        console.error("❌ Error rechazando cotización pública:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};
