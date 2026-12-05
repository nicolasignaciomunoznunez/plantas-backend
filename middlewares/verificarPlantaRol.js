import { Usuario } from "../models/usuarioModel.js";
import { pool } from "../db/connectDB.js";
import { logger } from "../utils/logger.js";

// ==================== REGLA CENTRAL DE ACCESO A PLANTAS ====================
// superadmin: todas las plantas (req.filtrosPlanta = {}).
// admin, tecnico, cliente: solo las plantas de usuario_plantas.
//
// Un usuario SIN plantas asignadas no debe ver nada. Como los modelos solo filtran
// cuando la lista tiene elementos, una lista vacía se reemplaza por [0]: ningún id
// AUTO_INCREMENT vale 0, así que `plantId IN (0)` no devuelve filas y
// `plantaIds.includes(x)` siempre es falso (falla cerrado).
export const PLANTA_INEXISTENTE = 0;

const calcularFiltrosPlanta = async (req) => {
  if (req.filtrosPlanta) return req.filtrosPlanta;

  const usuario = req.usuario || (req.usuarioId ? await Usuario.buscarPorId(req.usuarioId) : null);

  if (!usuario) {
    // Sin usuario autenticado: ninguna planta
    req.filtrosPlanta = { plantaIds: [PLANTA_INEXISTENTE] };
    return req.filtrosPlanta;
  }

  if (usuario.rol === 'superadmin') {
    req.filtrosPlanta = {};
    return req.filtrosPlanta;
  }

  const ids = ['admin', 'tecnico', 'cliente'].includes(usuario.rol)
    ? await Usuario.obtenerPlantaIdsAsignadas(usuario.id)
    : [];

  req.filtrosPlanta = { plantaIds: ids.length > 0 ? ids.map(Number) : [PLANTA_INEXISTENTE] };
  return req.filtrosPlanta;
};

// true si el usuario de la petición puede acceder a la planta indicada
export const puedeAccederPlanta = async (req, plantId) => {
  const filtros = await calcularFiltrosPlanta(req);
  if (!filtros.plantaIds) return true; // superadmin
  const id = Number(plantId);
  return Number.isInteger(id) && filtros.plantaIds.includes(id);
};

// Ids de planta permitidos, o null si puede ver todas (superadmin)
export const obtenerPlantaIdsPermitidas = async (req) => {
  const filtros = await calcularFiltrosPlanta(req);
  return filtros.plantaIds || null;
};

export const filtrarPlantasPorRol = () => {
  return async (req, res, next) => {
    try {
      req.filtrosPlanta = undefined; // recalcular siempre con el usuario actual
      const filtros = await calcularFiltrosPlanta(req);
      logger.log('🔍 [FILTRO PLANTAS] Usuario', req.usuarioId, '- Filtros:', filtros);
      next();
    } catch (error) {
      console.error("❌ Error en filtrado por rol:", error);
      res.status(500).json({
        success: false,
        message: "Error del servidor en filtrado de permisos."
      });
    }
  };
};

// Exige acceso a la planta indicada en la petición.
// origen: 'params.id' | 'params.plantId' | 'body.plantId' | 'body.plantaId' | 'query.plantaId'
// Si el valor no viene (p. ej. body sin plantId), deja pasar: el controlador valida el dato requerido.
export const exigirAccesoPlanta = (origen) => {
  const [seccion, campo] = origen.split('.');
  return async (req, res, next) => {
    try {
      const valor = req[seccion]?.[campo];
      if (valor === undefined || valor === null || valor === '') return next();

      if (!(await puedeAccederPlanta(req, valor))) {
        return res.status(403).json({
          success: false,
          message: "No tienes acceso a esta planta"
        });
      }
      next();
    } catch (error) {
      console.error("❌ Error verificando acceso a planta:", error);
      res.status(500).json({
        success: false,
        message: "Error del servidor en verificación de permisos."
      });
    }
  };
};

// Consultas para obtener la planta de un recurso por su id
const CONSULTAS_RECURSO = {
  incidencia: { sql: `SELECT plantId FROM incidencias WHERE id = ?`, nombre: "Incidencia no encontrada" },
  mantenimiento: { sql: `SELECT plantId FROM mantenimientos WHERE id = ?`, nombre: "Mantenimiento no encontrado" },
  reporte: { sql: `SELECT plantId FROM reportes WHERE id = ?`, nombre: "Reporte no encontrado" },
  checklist: {
    sql: `SELECT m.plantId FROM mantenimiento_checklist c
          INNER JOIN mantenimientos m ON m.id = c.mantenimientoId
          WHERE c.id = ?`,
    nombre: "Item de checklist no encontrado"
  }
};

// Exige que el recurso (incidencia, mantenimiento, reporte, checklist) exista
// y pertenezca a una planta del usuario. 404 si no existe, 403 si es de otra planta.
export const exigirAccesoRecurso = (tipo, param = 'id') => {
  const consulta = CONSULTAS_RECURSO[tipo];
  if (!consulta) throw new Error(`Tipo de recurso desconocido: ${tipo}`);

  return async (req, res, next) => {
    try {
      const [filas] = await pool.execute(consulta.sql, [req.params[param]]);
      if (filas.length === 0) {
        return res.status(404).json({ success: false, message: consulta.nombre });
      }

      if (!(await puedeAccederPlanta(req, filas[0].plantId))) {
        return res.status(403).json({
          success: false,
          message: "No tienes acceso a la planta de este registro"
        });
      }
      next();
    } catch (error) {
      console.error(`❌ Error verificando acceso a ${tipo}:`, error);
      res.status(500).json({
        success: false,
        message: "Error del servidor en verificación de permisos."
      });
    }
  };
};

// Solo SUPERADMIN puede crear plantas
export const prevenirCreacionPlantas = () => {
  return async (req, res, next) => {
    try {
      const usuario = req.usuario || await Usuario.buscarPorId(req.usuarioId);

      if (!usuario) {
        return res.status(404).json({
          success: false,
          message: "Usuario no encontrado."
        });
      }

      if (usuario.rol !== 'superadmin') {
        return res.status(403).json({
          success: false,
          message: "No tienes permisos para crear plantas. Solo el superadministrador puede realizar esta acción."
        });
      }

      logger.log(`✅ [CREACIÓN PLANTA] Permiso concedido para: ${usuario.rol}`);
      next();
    } catch (error) {
      console.error("❌ Error en verificación de creación de plantas:", error);
      res.status(500).json({
        success: false,
        message: "Error del servidor en verificación de permisos."
      });
    }
  };
};
