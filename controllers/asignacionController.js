// Técnico asignado a incidencias y mantenimientos (lo elige un admin).
//
// - PATCH /incidencias/:id/tecnico y /mantenimientos/:id/tecnico  { tecnicoId: number | null }
// - GET /plantas/:id/tecnicos: técnicos que se pueden asignar en esa planta
//
// Solo se asigna un técnico verificado con acceso a la planta del registro.
// El técnico recibe un push (no se avisa si se asigna a sí mismo ni si no cambia).
import { pool } from "../db/connectDB.js";
import { Incidencia } from "../models/incidenciaModel.js";
import { Mantenimiento } from "../models/mantenimientoModel.js";
import { Usuario } from "../models/usuarioModel.js";
import { avisarTecnicoAsignado } from "../services/notificaciones.js";

const RECURSOS = {
    incidencia: { Modelo: Incidencia, tabla: "incidencias", cerrado: "resuelto", nombre: "La incidencia" },
    mantenimiento: { Modelo: Mantenimiento, tabla: "mantenimientos", cerrado: "completado", nombre: "El mantenimiento" }
};

// null quita la asignación; si no, debe ser un técnico verificado con acceso a la planta.
// Devuelve { tecnicoId } o { error }.
export const validarTecnicoAsignable = async (valor, plantId) => {
    if (valor === null) return { tecnicoId: null };
    const id = Number(valor);
    if (typeof valor === "boolean" || !Number.isInteger(id) || id <= 0) {
        return { error: "tecnicoId debe ser el id de un técnico, o null para quitar la asignación" };
    }
    const usuario = await Usuario.buscarPorId(id);
    const valido = usuario && usuario.rol === "tecnico" && usuario.isVerified &&
        await Usuario.tieneAccesoAPlanta(id, plantId);
    if (!valido) {
        return { error: "El técnico debe tener la cuenta verificada y estar asignado a la planta" };
    }
    return { tecnicoId: id };
};

export const asignarTecnico = (tipo) => {
    const { Modelo, tabla, cerrado, nombre } = RECURSOS[tipo];
    return async (req, res) => {
        try {
            if (!req.body || !Object.hasOwn(req.body, "tecnicoId")) {
                return res.status(400).json({
                    success: false,
                    message: "Falta tecnicoId (usa null para quitar la asignación)"
                });
            }

            // exigirAccesoRecurso ya comprobó que existe y que es de una planta del usuario
            const antes = await Modelo.buscarPorId(req.params.id);
            const { tecnicoId, error } = await validarTecnicoAsignable(req.body.tecnicoId, antes.plantId);
            if (error) return res.status(400).json({ success: false, message: error });

            if (tecnicoId !== null && antes.estado === cerrado) {
                return res.status(409).json({
                    success: false,
                    message: `${nombre} ya está ${cerrado}: no se puede asignar un técnico`
                });
            }

            await pool.execute(`UPDATE ${tabla} SET tecnicoAsignadoId = ? WHERE id = ?`, [tecnicoId, antes.id]);
            const despues = await Modelo.buscarPorId(antes.id);

            res.status(200).json({
                success: true,
                message: tecnicoId ? `Técnico asignado: ${despues.tecnicoAsignadoNombre}` : "Asignación quitada",
                [tipo]: despues
            });
            avisarTecnicoAsignado(tipo, antes, despues, req.usuarioId);
        } catch (error) {
            console.error(`❌ Error asignando técnico (${tipo}):`, error.message);
            res.status(500).json({ success: false, message: "Error al asignar el técnico" });
        }
    };
};

// Técnicos verificados de la planta, para elegir a quién asignar
export const obtenerTecnicosPlanta = async (req, res) => {
    try {
        const tecnicos = await Usuario.obtenerPorPlantaYRoles(req.params.id, ["tecnico"]);
        res.status(200).json({
            success: true,
            tecnicos: tecnicos
                .map((t) => ({ id: t.id, nombre: t.nombre }))
                .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"))
        });
    } catch (error) {
        console.error("❌ Error obteniendo técnicos de la planta:", error.message);
        res.status(500).json({ success: false, message: "Error al obtener los técnicos" });
    }
};
