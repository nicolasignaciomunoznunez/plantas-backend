// services/notificaciones.js - Avisos por correo y push cuando un trabajo queda terminado
//
// - Incidencia resuelta: a quien la reportó (si sigue con acceso a la planta) y a los admin de la planta.
// - Mantenimiento completado: a los clientes y admin asignados a la planta.
// Nunca se avisa a quien hizo el cambio, ni a cuentas sin verificar. El envío corre
// después de responder: un fallo de correo no afecta la operación.
//
// Push (app móvil): los mismos destinatarios que el correo reciben también una
// notificación en cada teléfono registrado (tabla dispositivos_push). `data`
// lleva { tipo, id } para que la app abra la pantalla del registro.
import EmailService from "./BrevoService.js";
import ExpoPush from "./expoPush.js";
import { Usuario } from "../models/usuarioModel.js";
import { DispositivoPush } from "../models/dispositivoPushModel.js";
import { logger } from "../utils/logger.js";

// Envíos en curso (las pruebas esperan a que terminen con esperarNotificaciones)
const enCurso = new Set();

const enSegundoPlano = (tarea) => {
    const promesa = Promise.resolve()
        .then(tarea)
        .catch((error) => console.error("❌ [AVISOS] Error enviando avisos:", error.message))
        .finally(() => enCurso.delete(promesa));
    enCurso.add(promesa);
};

export const esperarNotificaciones = () => Promise.all([...enCurso]);

// Une listas de usuarios sin repetir y sin el autor del cambio
const destinatariosUnicos = (usuarios, actorId) => {
    const vistos = new Map();
    for (const u of usuarios) {
        if (!u?.email || Number(u.id) === Number(actorId) || vistos.has(u.id)) continue;
        vistos.set(u.id, u);
    }
    return [...vistos.values()];
};

const enviarATodos = async (destinatarios, enviar, etiqueta) => {
    const resultados = await Promise.allSettled(destinatarios.map(enviar));
    const fallidos = resultados.filter((r) => r.status === "rejected" || r.value?.success === false).length;
    logger.log(`📧 [AVISOS] ${etiqueta}: ${destinatarios.length - fallidos}/${destinatarios.length} correos enviados`);
};

// Push a los teléfonos de esos usuarios. Un fallo aquí no afecta a los correos.
const enviarPush = async (usuarios, { titulo, cuerpo, datos }, etiqueta) => {
    try {
        const dispositivos = await DispositivoPush.obtenerTokensDeUsuarios(usuarios.map((u) => u.id));
        if (!dispositivos.length) return;
        const resultado = await ExpoPush.enviar(dispositivos.map((d) => ({
            to: d.token,
            title: titulo,
            body: cuerpo,
            data: datos
        })));
        logger.log(`📱 [AVISOS] ${etiqueta}: ${resultado.enviados}/${dispositivos.length} push enviados`);
    } catch (error) {
        console.error("❌ [AVISOS] Error enviando push:", error.message);
    }
};

// Correo y push en paralelo
const avisar = (destinatarios, enviarCorreo, push, etiqueta) => Promise.all([
    enviarATodos(destinatarios, enviarCorreo, etiqueta),
    enviarPush(destinatarios, push, etiqueta)
]);

const incidenciaResuelta = async (incidencia, actorId) => {
    const admins = await Usuario.obtenerPorPlantaYRoles(incidencia.plantId, ["admin"]);
    const lista = [...admins];

    // El que reportó: solo si está verificado y todavía tiene acceso a la planta
    if (incidencia.userId) {
        const reportante = await Usuario.buscarPorId(incidencia.userId);
        if (reportante?.isVerified && await Usuario.tieneAccesoAPlanta(reportante.id, incidencia.plantId)) {
            lista.unshift(reportante);
        }
    }

    const destinatarios = destinatariosUnicos(lista, actorId);
    await avisar(
        destinatarios,
        (u) => EmailService.sendIncidenciaResueltaEmail(u.email, u.nombre, incidencia),
        {
            titulo: "Incidencia resuelta",
            cuerpo: incidencia.plantaNombre ? `${incidencia.titulo} (${incidencia.plantaNombre})` : incidencia.titulo,
            datos: { tipo: "incidencia", id: incidencia.id }
        },
        `incidencia ${incidencia.id} resuelta`
    );
};

const mantenimientoCompletado = async (mantenimiento, actorId) => {
    const usuarios = await Usuario.obtenerPorPlantaYRoles(mantenimiento.plantId, ["cliente", "admin"]);
    const destinatarios = destinatariosUnicos(usuarios, actorId);
    await avisar(
        destinatarios,
        (u) => EmailService.sendMantenimientoCompletadoEmail(u.email, u.nombre, mantenimiento),
        {
            titulo: "Mantenimiento completado",
            cuerpo: `Mantenimiento ${mantenimiento.tipo || ""} completado${mantenimiento.plantaNombre ? ` en ${mantenimiento.plantaNombre}` : ""}`.replace(/\s+/g, " "),
            datos: { tipo: "mantenimiento", id: mantenimiento.id }
        },
        `mantenimiento ${mantenimiento.id} completado`
    );
};

// Avisa solo cuando la incidencia PASA a resuelta (no si ya lo estaba)
export const avisarSiIncidenciaResuelta = (antes, despues, actorId) => {
    if (!despues || despues.estado !== "resuelto" || antes?.estado === "resuelto") return;
    enSegundoPlano(() => incidenciaResuelta(despues, actorId));
};

// Avisa solo cuando el mantenimiento PASA a completado
export const avisarSiMantenimientoCompletado = (antes, despues, actorId) => {
    if (!despues || despues.estado !== "completado" || antes?.estado === "completado") return;
    enSegundoPlano(() => mantenimientoCompletado(despues, actorId));
};

// Cotización aprobada o rechazada: a quien la creó y a los admin de la planta
const cotizacionRespondida = async (cotizacion, actorId) => {
    const admins = await Usuario.obtenerPorPlantaYRoles(cotizacion.plantId, ["admin"]);
    const lista = [...admins];
    const creador = await Usuario.buscarPorId(cotizacion.creadoPor);
    if (creador?.isVerified) lista.unshift(creador);

    const destinatarios = destinatariosUnicos(lista, actorId);
    await avisar(
        destinatarios,
        (u) => EmailService.sendCotizacionRespondidaEmail(u.email, u.nombre, cotizacion),
        {
            titulo: `Cotización ${cotizacion.estado}`,
            cuerpo: `${cotizacion.numero}: ${cotizacion.titulo}`,
            datos: { tipo: "cotizacion", id: cotizacion.id }
        },
        `cotización ${cotizacion.numero} ${cotizacion.estado}`
    );
};

export const avisarCotizacionRespondida = (cotizacion, actorId = null) => {
    if (!cotizacion || !["aprobada", "rechazada"].includes(cotizacion.estado)) return;
    enSegundoPlano(() => cotizacionRespondida(cotizacion, actorId));
};

// Solicitud de cotización de un cliente: a los admin de la planta
const solicitudCotizacion = async (solicitud) => {
    const admins = await Usuario.obtenerPorPlantaYRoles(solicitud.plantId, ["admin"]);
    const destinatarios = destinatariosUnicos(admins, solicitud.clienteId);
    await avisar(
        destinatarios,
        (u) => EmailService.sendSolicitudCotizacionEmail(u.email, u.nombre, solicitud),
        {
            titulo: "Nueva solicitud de cotización",
            cuerpo: solicitud.plantaNombre ? `${solicitud.titulo} (${solicitud.plantaNombre})` : solicitud.titulo,
            datos: { tipo: "solicitud", id: solicitud.id }
        },
        `solicitud de cotización ${solicitud.id}`
    );
};

export const avisarSolicitudCotizacion = (solicitud) => {
    if (!solicitud) return;
    enSegundoPlano(() => solicitudCotizacion(solicitud));
};

// Cotización enviada: el correo con el link lo manda el controlador; aquí solo
// el push al cliente, si tiene cuenta (una cotización puede ir a un email sin cuenta).
const cotizacionEnviada = async (cotizacion) => {
    const cliente = await Usuario.buscarPorId(cotizacion.clienteId);
    if (!cliente?.isVerified) return;
    await enviarPush(
        [cliente],
        {
            titulo: "Nueva cotización",
            cuerpo: `${cotizacion.numero}: ${cotizacion.titulo}`,
            datos: { tipo: "cotizacion", id: cotizacion.id }
        },
        `cotización ${cotizacion.numero} enviada`
    );
};

export const avisarCotizacionEnviada = (cotizacion) => {
    if (!cotizacion?.clienteId) return;
    enSegundoPlano(() => cotizacionEnviada(cotizacion));
};

// Técnico asignado a una incidencia o mantenimiento: push solo a ese técnico.
// No se avisa si la asignación no cambió, si se quitó, ni si se asignó a sí mismo.
const tecnicoAsignado = async (tipo, registro) => {
    const tecnico = await Usuario.buscarPorId(registro.tecnicoAsignadoId);
    if (!tecnico?.isVerified) return;
    const planta = registro.plantaNombre ? ` (${registro.plantaNombre})` : "";
    const push = tipo === "incidencia"
        ? { titulo: "Te asignaron una incidencia", cuerpo: `${registro.titulo}${planta}` }
        : { titulo: "Te asignaron un mantenimiento", cuerpo: `Mantenimiento ${registro.tipo || ""}${planta}`.replace(/\s+/g, " ") };
    await enviarPush(
        [tecnico],
        { ...push, datos: { tipo, id: registro.id } },
        `${tipo} ${registro.id} asignado a ${tecnico.id}`
    );
};

export const avisarTecnicoAsignado = (tipo, antes, despues, actorId) => {
    const nuevo = Number(despues?.tecnicoAsignadoId) || null;
    if (!nuevo || nuevo === Number(antes?.tecnicoAsignadoId) || nuevo === Number(actorId)) return;
    enSegundoPlano(() => tecnicoAsignado(tipo, despues));
};
