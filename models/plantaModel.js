import { pool } from "../db/connectDB.js";
import { logger } from "../utils/logger.js";
import { enteroAcotado } from "../utils/paginacion.js";

export class Planta {
    constructor(planta) {
        this.id = planta.id;
        this.nombre = planta.nombre;
        this.ubicacion = planta.ubicacion;
        // ❌ ELIMINAR: this.clienteId = planta.clienteId;
        // ❌ ELIMINAR: this.tecnicoId = planta.tecnicoId;
        // ❌ ELIMINAR: this.cliente = planta.cliente;
        // ❌ ELIMINAR: this.tecnico = planta.tecnico;
    }

    // Crear nueva planta (SIN clienteId)
    static async crear(datosPlanta) {
        try {
            const [resultado] = await pool.execute(
                `INSERT INTO plants (nombre, ubicacion) 
                 VALUES (?, ?)`,
                [datosPlanta.nombre, datosPlanta.ubicacion]
            );

            return await this.buscarPorId(resultado.insertId);
        } catch (error) {
            throw new Error(`Error al crear planta: ${error.message}`);
        }
    }

    // Buscar planta por ID (SIN joins de cliente/tecnico)
    static async buscarPorId(id) {
        try {
            const [plantas] = await pool.execute(
                `SELECT p.*
                 FROM plants p 
                 WHERE p.id = ?`,
                [id]
            );

            if (plantas.length === 0) {
                return null;
            }

            return new Planta(plantas[0]);
        } catch (error) {
            throw new Error(`Error al buscar planta por ID: ${error.message}`);
        }
    }

    static async obtenerTodas(limite = 10, pagina = 1, filtros = {}) {
    try {
        const limiteNum = enteroAcotado(limite, 50);
        const paginaNum = enteroAcotado(pagina, 1, 1, 1000000);
        
        if (isNaN(limiteNum) || isNaN(paginaNum) || limiteNum < 1 || paginaNum < 1) {
            throw new Error('Parámetros de paginación inválidos');
        }
        
        const offset = (paginaNum - 1) * limiteNum;
        
        let whereClause = 'WHERE 1=1';
        const valores = [];
        
        // ✅ CORREGIDO: Usar filtros.plantaIds del middleware
        if (filtros.plantaIds && filtros.plantaIds.length > 0) {
            const placeholders = filtros.plantaIds.map(() => '?').join(',');
            whereClause += ` AND p.id IN (${placeholders})`;
            valores.push(...filtros.plantaIds);
            logger.log('🔍 [PLANTA MODEL] Filtro por plantaIds:', filtros.plantaIds);
        }
        
        logger.log('🔍 [PLANTA MODEL] Query con filtros:', { whereClause, valores });
        
        // ✅ SOLUCIÓN: Usar valores directos para LIMIT y OFFSET
        const query = `
            SELECT p.*
            FROM plants p 
            ${whereClause}
            ORDER BY p.nombre 
            LIMIT ${limiteNum} OFFSET ${offset}
        `;
        
        logger.log('🔍 [PLANTA MODEL] Query final:', query);
        logger.log('🔍 [PLANTA MODEL] Valores:', valores);
        
        const [plantas] = await pool.execute(query, valores);
        
        logger.log('✅ [PLANTA MODEL] Plantas encontradas:', plantas.length);
        return plantas.map(planta => new Planta(planta));
        
    } catch (error) {
        console.error('❌ [PLANTA MODEL] Error en obtenerTodas:', error);
        throw new Error(`Error al obtener plantas: ${error.message}`);
    }
}

    // Obtener plantas por cliente (sistema muchos-a-muchos)
    static async obtenerPorCliente(clienteId) {
        try {
            const [plantas] = await pool.execute(
                `SELECT p.* 
                 FROM plants p
                 INNER JOIN usuario_plantas up ON p.id = up.planta_id
                 INNER JOIN users u ON u.id = up.usuario_id
                 WHERE up.usuario_id = ? AND u.rol = 'cliente'
                 ORDER BY p.nombre`,
                [clienteId]
            );

            return plantas.map(planta => new Planta(planta));
        } catch (error) {
            throw new Error(`Error al obtener plantas del cliente: ${error.message}`);
        }
    }

    // Actualizar planta (SIN clienteId/tecnicoId)
    static async actualizar(id, datosActualizados) {
        try {
            const camposPermitidos = ['nombre', 'ubicacion']; // ❌ ELIMINAR: 'clienteId', 'tecnicoId'
            const camposParaActualizar = [];
            const valores = [];

            for (const campo of camposPermitidos) {
                if (datosActualizados[campo] !== undefined) {
                    camposParaActualizar.push(`${campo} = ?`);
                    valores.push(datosActualizados[campo]);
                }
            }

            if (camposParaActualizar.length === 0) {
                throw new Error('No hay campos válidos para actualizar');
            }

            valores.push(id);

            const consulta = `UPDATE plants SET ${camposParaActualizar.join(', ')} WHERE id = ?`;
            await pool.execute(consulta, valores);

            return await this.buscarPorId(id);
        } catch (error) {
            throw new Error(`Error al actualizar planta: ${error.message}`);
        }
    }

    // Eliminar planta
    static async eliminar(id) {
        try {
            const [resultado] = await pool.execute(
                `DELETE FROM plants WHERE id = ?`,
                [id]
            );

            logger.log('✅ Planta eliminada (con eliminación en cascada)');
            return resultado.affectedRows > 0;
            
        } catch (error) {
            console.error('❌ Error al eliminar planta:', error);
            throw new Error(`Error al eliminar planta: ${error.message}`);
        }
    }

    // ❌ ELIMINAR: Métodos 1-a-1 obsoletos (asignarTecnico, desasignarTecnico)

    // Obtener plantas por técnico (sistema muchos-a-muchos)
    static async obtenerPorTecnico(tecnicoId) {
        try {
            const [plantas] = await pool.execute(
                `SELECT p.*
                 FROM plants p 
                 INNER JOIN usuario_plantas up ON p.id = up.planta_id
                 INNER JOIN users u ON u.id = up.usuario_id
                 WHERE up.usuario_id = ? AND u.rol = 'tecnico'
                 ORDER BY p.nombre`,
                [tecnicoId]
            );

            return plantas.map(planta => new Planta(planta));
        } catch (error) {
            throw new Error(`Error obteniendo plantas del técnico: ${error.message}`);
        }
    }

    // ✅ MÉTODOS MUCHOS-A-MUCHOS PARA TÉCNICOS (MANTENER)
    static async asignarTecnicos(plantaId, tecnicosIds) {
        try {
            // Eliminar técnicos existentes para esta planta
            await pool.execute(
                `DELETE up FROM usuario_plantas up
                 INNER JOIN users u ON u.id = up.usuario_id
                 WHERE up.planta_id = ? AND u.rol = 'tecnico'`,
                [plantaId]
            );

            // Insertar nuevos técnicos
            for (const tecnicoId of tecnicosIds) {
                await pool.execute(
                    `INSERT IGNORE INTO usuario_plantas (usuario_id, planta_id) 
                     VALUES (?, ?)`,
                    [tecnicoId, plantaId]
                );
            }

            return await this.buscarPorId(plantaId);
        } catch (error) {
            throw new Error(`Error asignando técnicos: ${error.message}`);
        }
    }

    static async obtenerTecnicos(plantaId) {
        try {
            const [tecnicos] = await pool.execute(
                `SELECT u.id, u.nombre, u.email, u.rol 
                 FROM users u
                 INNER JOIN usuario_plantas up ON u.id = up.usuario_id
                 WHERE up.planta_id = ? AND u.rol = 'tecnico'`,
                [plantaId]
            );
            return tecnicos;
        } catch (error) {
            throw new Error(`Error obteniendo técnicos: ${error.message}`);
        }
    }

    // ✅ MÉTODOS MUCHOS-A-MUCHOS PARA CLIENTES (MANTENER)
    static async asignarClientes(plantaId, clientesIds) {
        try {
            // Eliminar clientes existentes para esta planta
            await pool.execute(
                `DELETE up FROM usuario_plantas up
                 INNER JOIN users u ON u.id = up.usuario_id
                 WHERE up.planta_id = ? AND u.rol = 'cliente'`,
                [plantaId]
            );

            // Insertar nuevos clientes
            for (const clienteId of clientesIds) {
                await pool.execute(
                    `INSERT IGNORE INTO usuario_plantas (usuario_id, planta_id) 
                     VALUES (?, ?)`,
                    [clienteId, plantaId]
                );
            }

            return await this.buscarPorId(plantaId);
        } catch (error) {
            throw new Error(`Error asignando clientes: ${error.message}`);
        }
    }

    static async obtenerClientes(plantaId) {
        try {
            const [clientes] = await pool.execute(
                `SELECT u.id, u.nombre, u.email, u.rol 
                 FROM users u
                 INNER JOIN usuario_plantas up ON u.id = up.usuario_id
                 WHERE up.planta_id = ? AND u.rol = 'cliente'`,
                [plantaId]
            );
            return clientes;
        } catch (error) {
            throw new Error(`Error obteniendo clientes: ${error.message}`);
        }
    }

    // ✅ Obtener planta completa con técnicos y clientes
    static async obtenerPlantasCompletas(plantaId) {
        try {
            const planta = await this.buscarPorId(plantaId);
            if (!planta) return null;

            const tecnicos = await this.obtenerTecnicos(plantaId);
            const clientes = await this.obtenerClientes(plantaId);

            return {
                ...planta,
                tecnicos,
                clientes
            };
        } catch (error) {
            throw new Error(`Error obteniendo planta completa: ${error.message}`);
        }
    }

   
static async obtenerMetricasConsolidadas(filtros = {}) {
    try {
        logger.log('📊 [PLANTA MODEL] Obteniendo métricas - Filtros:', filtros);
        
        let whereClause = 'WHERE 1=1';
        const valores = [];
        
        if (filtros.plantaIds && filtros.plantaIds.length > 0) {
            const placeholders = filtros.plantaIds.map(() => '?').join(',');
            whereClause += ` AND id IN (${placeholders})`;
            valores.push(...filtros.plantaIds);
        }
        
        // ✅ VERSIÓN SUPER SIMPLE - Consultas separadas
        const [plantasCount] = await pool.execute(`SELECT COUNT(*) as total FROM plants ${whereClause}`, valores);
        const [incidenciasPendientes] = await pool.execute(`SELECT COUNT(*) as total FROM incidencias WHERE plantId IN (SELECT id FROM plants ${whereClause}) AND estado = 'pendiente'`, valores);
        const [incidenciasEnProgreso] = await pool.execute(`SELECT COUNT(*) as total FROM incidencias WHERE plantId IN (SELECT id FROM plants ${whereClause}) AND estado = 'en_progreso'`, valores);
        const [incidenciasResueltas] = await pool.execute(`SELECT COUNT(*) as total FROM incidencias WHERE plantId IN (SELECT id FROM plants ${whereClause}) AND estado = 'resuelto'`, valores);
        const [mantenimientosPendientes] = await pool.execute(`SELECT COUNT(*) as total FROM mantenimientos WHERE plantId IN (SELECT id FROM plants ${whereClause}) AND estado = 'pendiente'`, valores);
        const [mantenimientosCompletados] = await pool.execute(`SELECT COUNT(*) as total FROM mantenimientos WHERE plantId IN (SELECT id FROM plants ${whereClause}) AND estado = 'completado'`, valores);
        
        const totalPlantas = Number(plantasCount[0].total) || 0;
        const plantasConIncidencias = await this.contarPlantasConIncidencias(filtros);
        const plantasConMantenimiento = await this.contarPlantasConMantenimientos(filtros);
        const plantasOperativas = totalPlantas - plantasConIncidencias;
        
        return {
            totalPlantas,
            plantasConIncidencias,
            plantasConMantenimiento,
            plantasOperativas,
            incidencias: {
                pendientes: Number(incidenciasPendientes[0].total) || 0,
                enProgreso: Number(incidenciasEnProgreso[0].total) || 0,
                resueltas: Number(incidenciasResueltas[0].total) || 0
            },
            mantenimientos: {
                pendientes: Number(mantenimientosPendientes[0].total) || 0,
                enProgreso: 0, // Si necesitas este dato
                completados: Number(mantenimientosCompletados[0].total) || 0
            }
        };
        
    } catch (error) {
        console.error('❌ [PLANTA MODEL] Error en obtenerMetricasConsolidadas:', error);
        throw new Error(`Error obteniendo métricas: ${error.message}`);
    }
}

// Métodos auxiliares para la versión simple
static async contarPlantasConIncidencias(filtros = {}) {
    let whereClause = 'WHERE 1=1';
    const valores = [];
    
    if (filtros.plantaIds && filtros.plantaIds.length > 0) {
        const placeholders = filtros.plantaIds.map(() => '?').join(',');
        whereClause += ` AND p.id IN (${placeholders})`;
        valores.push(...filtros.plantaIds);
    }
    
    const [result] = await pool.execute(
        `SELECT COUNT(DISTINCT p.id) as total 
         FROM plants p 
         INNER JOIN incidencias i ON p.id = i.plantId 
         ${whereClause} AND i.estado = 'pendiente'`,
        valores
    );
    
    return Number(result[0].total) || 0;
}

static async contarPlantasConMantenimientos(filtros = {}) {
    let whereClause = 'WHERE 1=1';
    const valores = [];
    
    if (filtros.plantaIds && filtros.plantaIds.length > 0) {
        const placeholders = filtros.plantaIds.map(() => '?').join(',');
        whereClause += ` AND p.id IN (${placeholders})`;
        valores.push(...filtros.plantaIds);
    }
    
    const [result] = await pool.execute(
        `SELECT COUNT(DISTINCT p.id) as total 
         FROM plants p 
         INNER JOIN mantenimientos m ON p.id = m.plantId 
         ${whereClause} AND m.estado = 'pendiente'`,
        valores
    );
    
    return Number(result[0].total) || 0;
}

static async obtenerPlantasConEstados(filtros = {}) {
    try {
        logger.log('🏭 [PLANTA MODEL] Obteniendo plantas con estados - Filtros:', filtros);
        
        let whereClause = 'WHERE 1=1';
        const valores = [];
        
        // ✅ AGREGAR FILTRO por plantaIds
        if (filtros.plantaIds && filtros.plantaIds.length > 0) {
            const placeholders = filtros.plantaIds.map(() => '?').join(',');
            whereClause += ` AND p.id IN (${placeholders})`;
            valores.push(...filtros.plantaIds);
        }
        
        const query = `
            SELECT 
                p.id,
                p.nombre,
                p.ubicacion,
                COUNT(DISTINCT i.id) as totalIncidencias,
                COUNT(DISTINCT CASE WHEN i.estado = 'resuelto' THEN i.id END) as incidenciasResueltas,
                COUNT(DISTINCT CASE WHEN i.estado = 'pendiente' THEN i.id END) as incidenciasPendientes,
                COUNT(DISTINCT CASE WHEN i.estado = 'en_progreso' THEN i.id END) as incidenciasEnProgreso,
                COUNT(DISTINCT m.id) as mantenimientosPendientes,
                
                CASE 
                    WHEN COUNT(DISTINCT CASE WHEN i.estado = 'pendiente' THEN i.id END) > 2 THEN 'critical'
                    WHEN COUNT(DISTINCT CASE WHEN i.estado = 'pendiente' THEN i.id END) > 0 THEN 'attention' 
                    WHEN COUNT(DISTINCT CASE WHEN i.estado = 'en_progreso' THEN i.id END) > 0 THEN 'attention'
                    ELSE 'optimal'
                END as estado
            FROM plants p
            LEFT JOIN incidencias i ON p.id = i.plantId
            LEFT JOIN mantenimientos m ON p.id = m.plantId AND m.estado = 'pendiente'
            ${whereClause}
            GROUP BY p.id, p.nombre, p.ubicacion
            ORDER BY p.nombre
        `;

        logger.log('🔍 [PLANTA MODEL] Query plantas con estados:', query);
        logger.log('🔍 [PLANTA MODEL] Valores:', valores);
        
        const [plantas] = await pool.execute(query, valores);
        
        logger.log('✅ [PLANTA MODEL] Plantas con estados obtenidas:', plantas.length);
        
        return plantas.map(planta => {
            const totalIncidencias = Number(planta.totalIncidencias) || 0;
            const incidenciasResueltas = Number(planta.incidenciasResueltas) || 0;
            
            const tasaResolucion = totalIncidencias > 0 
                ? Math.round((incidenciasResueltas / totalIncidencias) * 100)
                : 100;

            return {
                id: planta.id,
                nombre: planta.nombre,
                ubicacion: planta.ubicacion,
                tasaResolucion: tasaResolucion,
                estados: {
                    planta: planta.estado,
                    incidenciasPendientes: Number(planta.incidenciasPendientes) || 0,
                    incidenciasEnProgreso: Number(planta.incidenciasEnProgreso) || 0,
                    incidenciasResueltas: incidenciasResueltas,
                    mantenimientosPendientes: Number(planta.mantenimientosPendientes) || 0
                }
            };
        });
        
    } catch (error) {
        console.error('❌ [PLANTA MODEL] Error en obtenerPlantasConEstados:', error);
        throw new Error(`Error obteniendo plantas con estados: ${error.message}`);
    }
}

static async obtenerResumenDashboard(filtros = {}) {
    try {
        logger.log('🎯 [PLANTA MODEL] Obteniendo resumen dashboard - Filtros:', filtros);
        
        let whereClause = 'WHERE 1=1';
        const valores = [];
        
        // ✅ AGREGAR FILTRO por plantaIds
        if (filtros.plantaIds && filtros.plantaIds.length > 0) {
            const placeholders = filtros.plantaIds.map(() => '?').join(',');
            whereClause += ` AND p.id IN (${placeholders})`;
            valores.push(...filtros.plantaIds);
        }
        
        const query = `
            SELECT 
                p.id,
                p.nombre,
                p.ubicacion,
                NULL as nivelLocal,
                NULL as ultimaLectura, 
                (SELECT COUNT(*) FROM incidencias i WHERE i.plantId = p.id AND i.estado = 'pendiente') as incidenciasPendientes,
                (SELECT COUNT(*) FROM mantenimientos m WHERE m.plantId = p.id AND m.estado = 'pendiente') as mantenimientosPendientes
            FROM plants p
            ${whereClause}
            ORDER BY p.nombre
            LIMIT 10
        `;

        logger.log('🔍 [PLANTA MODEL] Query resumen dashboard:', query);
        logger.log('🔍 [PLANTA MODEL] Valores:', valores);
        
        const [resumen] = await pool.execute(query, valores);
        
        logger.log('✅ [PLANTA MODEL] Resumen dashboard obtenido:', resumen.length);
        
        return resumen.map(item => ({
            id: item.id,
            nombre: item.nombre,
            ubicacion: item.ubicacion,
            nivelLocal: item.nivelLocal,
            ultimaLectura: item.ultimaLectura,
            incidenciasPendientes: parseInt(item.incidenciasPendientes) || 0,
            mantenimientosPendientes: parseInt(item.mantenimientosPendientes) || 0,
            estado: item.incidenciasPendientes > 0 ? 'con_incidencias' : 'operativa'
        }));
        
    } catch (error) {
        console.error('❌ [PLANTA MODEL] Error en obtenerResumenDashboard:', error);
        throw new Error(`Error obteniendo resumen dashboard: ${error.message}`);
    }
}


}