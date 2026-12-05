import { Planta } from "../models/plantaModel.js";
import { Usuario } from "../models/usuarioModel.js";
import { logger } from "../utils/logger.js";

// Valida que todos los ids existan y tengan el rol esperado (evita, p. ej., que un admin
// se agregue a sí mismo como "técnico" de una planta). Devuelve un mensaje de error o null.
const validarUsuariosConRol = async (ids, rolEsperado) => {
    for (const id of ids) {
        const idNum = Number(id);
        if (!Number.isInteger(idNum) || idNum <= 0) {
            return `Id de usuario inválido: ${id}`;
        }
        const usuario = await Usuario.buscarPorId(idNum);
        if (!usuario) {
            return `El usuario ${id} no existe`;
        }
        if (usuario.rol !== rolEsperado) {
            return `El usuario ${id} no tiene rol ${rolEsperado}`;
        }
    }
    return null;
};

// Para admin: deja solo las plantas que él mismo tiene asignadas (superadmin ve todas)
const limitarAPlantasPermitidas = (req, plantas) => {
    const permitidas = req.filtrosPlanta?.plantaIds;
    if (!permitidas) return plantas;
    return plantas.filter(p => permitidas.includes(Number(p.id)));
};

export const crearPlanta = async (req, res) => {
    try {
        const { nombre, ubicacion } = req.body; // ❌ ELIMINAR: clienteId

        if (!nombre || !ubicacion) { // ❌ ELIMINAR: || !clienteId
            return res.status(400).json({
                success: false,
                message: "Nombre y ubicación son requeridos" // Actualizar mensaje
            });
        }

        const nuevaPlanta = await Planta.crear({
            nombre,
            ubicacion
            // ❌ ELIMINAR: clienteId
        });

        res.status(201).json({
            success: true,
            message: "Planta creada correctamente",
            planta: nuevaPlanta
        });
    } catch (error) {
        logger.log("Error al crear planta:", error);
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};
export const obtenerPlanta = async (req, res) => {
    try {
        const { id } = req.params;
        
        // ✅ VERIFICAR ACCESO: Usar el método que verifica usuario_plantas
        const tieneAcceso = await Usuario.tieneAccesoAPlanta(req.usuarioId, id);
        
        if (!tieneAcceso && req.usuario.rol !== 'superadmin') {
            return res.status(403).json({
                success: false,
                message: "No tienes acceso a esta planta"
            });
        }

        const planta = await Planta.buscarPorId(id);

        if (!planta) {
            return res.status(404).json({
                success: false,
                message: "Planta no encontrada"
            });
        }

        res.status(200).json({
            success: true,
            planta
        });
    } catch (error) {
        logger.log("Error al obtener planta:", error);
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

export const obtenerPlantas = async (req, res) => {
    try {
        const { limite = 50, pagina = 1 } = req.query;
        const { filtrosPlanta = {} } = req;
        
        logger.log('🔍 [CONTROLLER] Filtros aplicados:', filtrosPlanta);
        logger.log('👤 [CONTROLLER] Usuario:', req.usuario?.email, 'Rol:', req.usuario?.rol);
        
        // ✅ CORREGIDO: Pasar los filtros al modelo
        const plantas = await Planta.obtenerTodas(limite, pagina, filtrosPlanta);

        res.status(200).json({
            success: true,
            plantas,
            paginacion: {
                limite: parseInt(limite),
                pagina: parseInt(pagina)
            }
        });
    } catch (error) {
        logger.log("❌ [CONTROLLER] Error al obtener plantas:", error);
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

export const obtenerPlantasCliente = async (req, res) => {
  try {
    const { clienteId } = req.params;
    
    logger.log('🔍 [CONTROLLER] Obteniendo plantas para cliente:', clienteId);
    
    // ✅ VERIFICAR: Si el usuario actual es el cliente o tiene permisos
    if (req.usuario.rol === 'cliente' && req.usuarioId !== parseInt(clienteId)) {
        return res.status(403).json({
            success: false,
            message: "Solo puedes ver tus propias plantas"
        });
    }
    
    const plantas = limitarAPlantasPermitidas(req, await Planta.obtenerPorCliente(clienteId));
    
    logger.log('📊 [CONTROLLER] Plantas encontradas:', plantas.length);
    
    res.status(200).json({
      success: true,
      plantas
    });
  } catch (error) {
    console.error('❌ [CONTROLLER] Error obteniendo plantas del cliente:', error);
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


export const actualizarPlanta = async (req, res) => {
    try {
        const { id } = req.params;
        const datosActualizados = req.body;

        // ✅ VERIFICAR ACCESO ANTES de actualizar
        const tieneAcceso = await Usuario.tieneAccesoAPlanta(req.usuarioId, id);
        
        if (!tieneAcceso && req.usuario.rol !== 'superadmin') {
            return res.status(403).json({
                success: false,
                message: "No tienes permisos para actualizar esta planta"
            });
        }

        const plantaActualizada = await Planta.actualizar(id, datosActualizados);

        res.status(200).json({
            success: true,
            message: "Planta actualizada correctamente",
            planta: plantaActualizada
        });
    } catch (error) {
        logger.log("Error al actualizar planta:", error);
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
}

export const eliminarPlanta = async (req, res) => {
    try {
        const { id } = req.params;

        logger.log('🗑️ Intentando eliminar planta ID:', id);

        // ✅ VERIFICAR ACCESO ANTES de eliminar
        const tieneAcceso = await Usuario.tieneAccesoAPlanta(req.usuarioId, id);
        
        if (!tieneAcceso && req.usuario.rol !== 'superadmin') {
            return res.status(403).json({
                success: false,
                message: "No tienes permisos para eliminar esta planta"
            });
        }

        const eliminado = await Planta.eliminar(id);

        if (!eliminado) {
            return res.status(404).json({
                success: false,
                message: "Planta no encontrada"
            });
        }

        logger.log('✅ Planta eliminada exitosamente');
        res.status(200).json({
            success: true,
            message: "Planta y todos sus registros relacionados eliminados correctamente"
        });
    } catch (error) {
        logger.log("Error al eliminar planta:", error);
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

// ✅ ASIGNAR/DESASIGNAR PLANTA A USUARIO - VERSIÓN CORREGIDA
export const asignarPlantaUsuario = async (req, res) => {
  try {
    const { usuarioId, plantaId, accion } = req.body;

    logger.log('🏭 [PLANTA CONTROLLER] Asignando planta:', { usuarioId, plantaId, accion });

    // Verificar permisos
    if (!['superadmin', 'admin'].includes(req.usuario.rol)) {
      return res.status(403).json({
        success: false,
        message: "No tienes permisos para asignar plantas"
      });
    }

    // Validar datos
    if (!usuarioId || !plantaId || !accion) {
      return res.status(400).json({
        success: false,
        message: "Datos incompletos"
      });
    }

    // Obtener usuario y planta
    const usuario = await Usuario.buscarPorId(usuarioId);
    if (!usuario) {
      return res.status(404).json({
        success: false,
        message: "Usuario no encontrado"
      });
    }

    const planta = await Planta.buscarPorId(plantaId);
    if (!planta) {
      return res.status(404).json({
        success: false,
        message: "Planta no encontrada"
      });
    }

    let plantaActualizada;

    if (accion === 'asignar') {
      if (usuario.rol === 'tecnico') {
        // ✅ TÉCNICO: Sistema muchos-a-muchos
        const plantaCompleta = await Planta.obtenerPlantasCompletas(plantaId);
        const tecnicosActuales = plantaCompleta?.tecnicos?.map(t => t.id) || [];
        
        if (tecnicosActuales.includes(parseInt(usuarioId))) {
          return res.status(400).json({
            success: false,
            message: "El técnico ya está asignado a esta planta"
          });
        }

        const nuevosTecnicos = [...tecnicosActuales, parseInt(usuarioId)];
        plantaActualizada = await Planta.asignarTecnicos(plantaId, nuevosTecnicos);
        
      } else if (usuario.rol === 'cliente') {
        // ✅ CLIENTE: Sistema muchos-a-muchos (pero con restricción de 1 planta por cliente)
        const plantaCompleta = await Planta.obtenerPlantasCompletas(plantaId);
        const clientesActuales = plantaCompleta?.clientes?.map(c => c.id) || [];
        
        // Verificar que el cliente no tenga ya una planta asignada (en CUALQUIER planta)
        const plantasDelCliente = await Planta.obtenerPorCliente(usuarioId);
        if (plantasDelCliente.length > 0) {
          return res.status(400).json({
            success: false,
            message: "El cliente ya tiene una planta asignada"
          });
        }

        // Verificar si ya está en esta planta
        if (clientesActuales.includes(parseInt(usuarioId))) {
          return res.status(400).json({
            success: false,
            message: "El cliente ya está asignado a esta planta"
          });
        }

        // Agregar el nuevo cliente
        const nuevosClientes = [...clientesActuales, parseInt(usuarioId)];
        plantaActualizada = await Planta.asignarClientes(plantaId, nuevosClientes);
      } else {
        return res.status(400).json({
          success: false,
          message: "Solo se pueden asignar plantas a técnicos y clientes"
        });
      }
    } else if (accion === 'desasignar') {
      if (usuario.rol === 'tecnico') {
        // ✅ TÉCNICO: Quitar de lista
        const plantaCompleta = await Planta.obtenerPlantasCompletas(plantaId);
        const tecnicosActuales = plantaCompleta?.tecnicos?.map(t => t.id) || [];
        
        const nuevosTecnicos = tecnicosActuales.filter(id => id !== parseInt(usuarioId));
        plantaActualizada = await Planta.asignarTecnicos(plantaId, nuevosTecnicos);
        
      } else if (usuario.rol === 'cliente') {
        // ✅ CLIENTE: Quitar de lista
        const plantaCompleta = await Planta.obtenerPlantasCompletas(plantaId);
        const clientesActuales = plantaCompleta?.clientes?.map(c => c.id) || [];
        
        const nuevosClientes = clientesActuales.filter(id => id !== parseInt(usuarioId));
        plantaActualizada = await Planta.asignarClientes(plantaId, nuevosClientes);
      }
    } else {
      return res.status(400).json({
        success: false,
        message: "Acción no válida"
      });
    }

    res.status(200).json({
      success: true,
      message: `Planta ${accion === 'asignar' ? 'asignada' : 'desasignada'} correctamente`,
      planta: plantaActualizada
    });

  } catch (error) {
    logger.log("❌ [PLANTA CONTROLLER] Error asignando planta:", error);
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// ✅ Obtener plantas por usuario
// ✅ Obtener plantas por usuario - ACTUALIZADO
export const obtenerPlantasUsuario = async (req, res) => {
  try {
    const { usuarioId } = req.params;
    const { filtrosPlanta = {} } = req; // ✅ AGREGAR esto

    logger.log('🔍 [PLANTA CONTROLLER] Obteniendo plantas para usuario:', usuarioId);

    const usuario = await Usuario.buscarPorId(usuarioId);
    if (!usuario) {
      return res.status(404).json({
        success: false,
        message: "Usuario no encontrado"
      });
    }

    let plantas;

    if (usuario.rol === 'tecnico') {
      // ✅ CORREGIDO: Pasar filtros al modelo
      plantas = await Planta.obtenerPorTecnico(usuarioId);
    } else if (usuario.rol === 'cliente') {
      plantas = await Planta.obtenerPorCliente(usuarioId);
    } else {
      return res.status(400).json({
        success: false,
        message: "Solo se pueden obtener plantas de técnicos y clientes"
      });
    }

    res.status(200).json({
      success: true,
      plantas: limitarAPlantasPermitidas(req, plantas)
    });

  } catch (error) {
    logger.log("❌ [PLANTA CONTROLLER] Error obteniendo plantas usuario:", error);
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};



// ✅ Asignar múltiples técnicos a una planta
export const asignarMultiplesTecnicos = async (req, res) => {
  try {
    const { id } = req.params;
    const { tecnicosIds } = req.body;

    logger.log('👥 [PLANTA CONTROLLER] Asignando múltiples técnicos:', { plantaId: id, tecnicosIds });

    if (!tecnicosIds || !Array.isArray(tecnicosIds)) {
      return res.status(400).json({
        success: false,
        message: "Lista de técnicos es requerida"
      });
    }

    const errorTecnicos = await validarUsuariosConRol(tecnicosIds, 'tecnico');
    if (errorTecnicos) {
      return res.status(400).json({ success: false, message: errorTecnicos });
    }

    const plantaActualizada = await Planta.asignarTecnicos(id, tecnicosIds);

    res.status(200).json({
      success: true,
      message: `${tecnicosIds.length} técnicos asignados correctamente a la planta`,
      planta: plantaActualizada
    });

  } catch (error) {
    logger.log("❌ [PLANTA CONTROLLER] Error asignando múltiples técnicos:", error);
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// ✅ Asignar múltiples clientes a una planta
export const asignarMultiplesClientes = async (req, res) => {
  try {
    const { id } = req.params;
    const { clientesIds } = req.body;

    logger.log('👥 [PLANTA CONTROLLER] Asignando múltiples clientes:', { plantaId: id, clientesIds });

    if (!clientesIds || !Array.isArray(clientesIds)) {
      return res.status(400).json({
        success: false,
        message: "Lista de clientes es requerida"
      });
    }

    const errorClientes = await validarUsuariosConRol(clientesIds, 'cliente');
    if (errorClientes) {
      return res.status(400).json({ success: false, message: errorClientes });
    }

    // Verificar que ningún cliente ya tenga planta asignada
    for (const clienteId of clientesIds) {
      const plantasDelCliente = await Planta.obtenerPorCliente(clienteId);
      if (plantasDelCliente.some(p => Number(p.id) !== Number(id))) {
        return res.status(400).json({
          success: false,
          message: `El cliente ${clienteId} ya tiene una planta asignada`
        });
      }
    }

    const plantaActualizada = await Planta.asignarClientes(id, clientesIds);

    res.status(200).json({
      success: true,
      message: `${clientesIds.length} clientes asignados correctamente a la planta`,
      planta: plantaActualizada
    });

  } catch (error) {
    logger.log("❌ [PLANTA CONTROLLER] Error asignando múltiples clientes:", error);
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// ✅ Obtener todas las plantas con relaciones completas
export const obtenerPlantasCompletas = async (req, res) => {
  try {
    const { limite = 50, pagina = 1 } = req.query;

    logger.log('🔍 [PLANTA CONTROLLER] Obteniendo todas las plantas completas');

    const plantas = await Planta.obtenerTodas(limite, pagina);

    const plantasCompletas = await Promise.all(
      plantas.map(async (planta) => {
        try {
          return await Planta.obtenerPlantasCompletas(planta.id);
        } catch (error) {
          console.error(`Error obteniendo planta completa ${planta.id}:`, error);
          return planta;
        }
      })
    );

    res.status(200).json({
      success: true,
      plantas: plantasCompletas,
      paginacion: {
        limite: parseInt(limite),
        pagina: parseInt(pagina)
      }
    });

  } catch (error) {
    logger.log("❌ [PLANTA CONTROLLER] Error obteniendo plantas completas:", error);
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


export const obtenerPlantasDashboard = async (req, res) => {
  try {
    const { filtrosPlanta = {} } = req;
    
    // ✅ CORREGIDO: Pasar filtros al método del dashboard
    const plantas = await Planta.obtenerPlantasConEstados(filtrosPlanta);
    
    res.json({ 
        success: true, 
        plantas,
        filtrosAplicados: filtrosPlanta // Para debug
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};


export const obtenerPlantaCompleta = async (req, res) => {
  try {
    const { id } = req.params;
    
    logger.log('🔍 [PLANTA CONTROLLER] Obteniendo planta completa ID:', id);

    // ✅ VERIFICAR ACCESO
    const tieneAcceso = await Usuario.tieneAccesoAPlanta(req.usuarioId, id);
    
    if (!tieneAcceso && req.usuario.rol !== 'superadmin') {
      return res.status(403).json({
        success: false,
        message: "No tienes acceso a esta planta"
      });
    }

    const plantaCompleta = await Planta.obtenerPlantasCompletas(id);

    if (!plantaCompleta) {
      return res.status(404).json({
        success: false,
        message: "Planta no encontrada"
      });
    }

    res.status(200).json({
      success: true,
      planta: plantaCompleta
    });

  } catch (error) {
    logger.log("❌ [PLANTA CONTROLLER] Error obteniendo planta completa:", error);
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};