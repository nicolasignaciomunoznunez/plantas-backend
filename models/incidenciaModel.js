import { pool } from "../db/connectDB.js";
import { logger } from "../utils/logger.js";
import { enteroAcotado } from "../utils/paginacion.js";

export class Incidencia {
    constructor(incidencia) {
         this.id = incidencia.id;
        this.plantId = incidencia.plantId;
        this.userId = incidencia.userId;
        this.titulo = incidencia.titulo;
        this.descripcion = incidencia.descripcion;
        this.estado = incidencia.estado;
        this.fechaReporte = incidencia.fechaReporte;
        this.fechaResolucion = incidencia.fechaResolucion;
        this.usuario = incidencia.usuario;
        this.planta = incidencia.planta;
        this.plantaNombre = incidencia.plantaNombre;
        this.usuarioNombre = incidencia.usuarioNombre;
        this.resumenTrabajo = incidencia.resumenTrabajo;
        this.tecnicoCompletoId = incidencia.tecnico_completo_id ?? incidencia.tecnicoCompletoId ?? null;
        this.tecnicoAsignadoId = incidencia.tecnicoAsignadoId ?? null;
        this.tecnicoAsignadoNombre = incidencia.tecnicoAsignadoNombre ?? null;
        this.fotos = incidencia.fotos || [];
        this.materiales = incidencia.materiales || [];
    }

    // Crear nueva incidencia
    static async crear(datosIncidencia) {
        try {
            const [resultado] = await pool.execute(
                `INSERT INTO incidencias (plantId, userId, titulo, descripcion, estado) 
                 VALUES (?, ?, ?, ?, ?)`,
                [
                    datosIncidencia.plantId,
                    datosIncidencia.userId,
                    datosIncidencia.titulo,
                    datosIncidencia.descripcion,
                    datosIncidencia.estado || 'pendiente'
                ]
            );

            return await this.buscarPorId(resultado.insertId);
        } catch (error) {
            throw new Error(`Error al crear incidencia: ${error.message}`);
        }
    }

    // Buscar incidencia por ID
    static async buscarPorId(id) {
        try {
            const [incidencias] = await pool.execute(
                `SELECT i.*, ta.nombre as tecnicoAsignadoNombre, u.nombre as usuarioNombre, p.nombre as plantaNombre 
                 FROM incidencias i 
                 LEFT JOIN users u ON i.userId = u.id
                 LEFT JOIN users ta ON i.tecnicoAsignadoId = ta.id 
                 LEFT JOIN plants p ON i.plantId = p.id 
                 WHERE i.id = ?`,
                [id]
            );

            if (incidencias.length === 0) {
                return null;
            }

            return new Incidencia(incidencias[0]);
        } catch (error) {
            throw new Error(`Error al buscar incidencia por ID: ${error.message}`);
        }
    }

   // Obtener todas las incidencias - ALTERNATIVA MÁS SEGURA
static async obtenerTodas(limite = 10, pagina = 1, filtros = {}) {
    try {
        const limiteNum = enteroAcotado(limite, 50);
        const paginaNum = enteroAcotado(pagina, 1, 1, 1000000);
        
        if (isNaN(limiteNum) || isNaN(paginaNum) || limiteNum < 1 || paginaNum < 1) {
            throw new Error('Parámetros de paginación inválidos');
        }
        
        const offset = (paginaNum - 1) * limiteNum;
        
        let query = `
            SELECT i.*, ta.nombre as tecnicoAsignadoNombre, u.nombre as usuarioNombre, p.nombre as plantaNombre 
            FROM incidencias i 
            LEFT JOIN users u ON i.userId = u.id
            LEFT JOIN users ta ON i.tecnicoAsignadoId = ta.id 
            LEFT JOIN plants p ON i.plantId = p.id 
        `;
        
        const condiciones = [];
        const parametros = [];
        
        // ✅ NUEVO: Filtrar por plantaIds del middleware
        if (filtros.plantaIds && filtros.plantaIds.length > 0) {
            const placeholders = filtros.plantaIds.map(() => '?').join(',');
            condiciones.push(`i.plantId IN (${placeholders})`);
            parametros.push(...filtros.plantaIds);
        }
        
        if (filtros.userId) {
            condiciones.push('i.userId = ?');
            parametros.push(filtros.userId);
        }
        
        if (filtros.plantId) {
            condiciones.push('i.plantId = ?');
            parametros.push(filtros.plantId);
        }
        
        if (filtros.estado) {
            condiciones.push('i.estado = ?');
            parametros.push(filtros.estado);
        }

        // "Asignadas a mí" (técnico)
        if (filtros.tecnicoAsignadoId) {
            condiciones.push('i.tecnicoAsignadoId = ?');
            parametros.push(filtros.tecnicoAsignadoId);
        }
        
        if (condiciones.length > 0) {
            query += ` WHERE ${condiciones.join(' AND ')}`;
        }
        
        query += ` ORDER BY i.fechaReporte DESC LIMIT ${limiteNum} OFFSET ${offset}`;
        
        logger.log('🔍 [INCIDENCIA MODEL] Query obtenerTodas:', { query, parametros });
        
        const [incidencias] = await pool.execute(query, parametros);
        
        return incidencias.map(incidencia => new Incidencia(incidencia));
    } catch (error) {
        console.error('❌ Error en obtenerTodas incidencias:', error);
        throw new Error(`Error al obtener incidencias: ${error.message}`);
    }
}

    // Obtener incidencias por planta - MODIFICADO PARA ACEPTAR FILTROS
    static async obtenerPorPlanta(plantId, filtros = {}) {
        try {
            let query = `
                SELECT i.*, ta.nombre as tecnicoAsignadoNombre, u.nombre as usuarioNombre, p.nombre as plantaNombre 
                FROM incidencias i 
                LEFT JOIN users u ON i.userId = u.id
                LEFT JOIN users ta ON i.tecnicoAsignadoId = ta.id 
                LEFT JOIN plants p ON i.plantId = p.id 
                WHERE i.plantId = ? 
            `;
            
            const parametros = [plantId];
            
            if (filtros.userId) {
                query += ` AND i.userId = ?`;
                parametros.push(filtros.userId);
            }
            
            if (filtros.estado) {
                query += ` AND i.estado = ?`;
                parametros.push(filtros.estado);
            }
            
            query += ` ORDER BY i.fechaReporte DESC`;
            
            logger.log('🔍 [MODEL] Query obtenerPorPlanta:', { query, parametros });
            
            const [incidencias] = await pool.execute(query, parametros);

            return incidencias.map(incidencia => new Incidencia(incidencia));
        } catch (error) {
            throw new Error(`Error al obtener incidencias por planta: ${error.message}`);
        }
    }

    // Obtener incidencias por estado - MODIFICADO PARA ACEPTAR FILTROS
    static async obtenerPorEstado(estado, filtros = {}) {
        try {
            let query = `
                SELECT i.*, ta.nombre as tecnicoAsignadoNombre, u.nombre as usuarioNombre, p.nombre as plantaNombre 
                FROM incidencias i 
                LEFT JOIN users u ON i.userId = u.id
                LEFT JOIN users ta ON i.tecnicoAsignadoId = ta.id 
                LEFT JOIN plants p ON i.plantId = p.id 
                WHERE i.estado = ? 
            `;
            
            const parametros = [estado];
            
            if (filtros.userId) {
                query += ` AND i.userId = ?`;
                parametros.push(filtros.userId);
            }
            
            if (filtros.plantId) {
                query += ` AND i.plantId = ?`;
                parametros.push(filtros.plantId);
            }
            
            query += ` ORDER BY i.fechaReporte DESC`;
            
            logger.log('🔍 [MODEL] Query obtenerPorEstado:', { query, parametros });
            
            const [incidencias] = await pool.execute(query, parametros);

            return incidencias.map(incidencia => new Incidencia(incidencia));
        } catch (error) {
            throw new Error(`Error al obtener incidencias por estado: ${error.message}`);
        }
    }

    // Actualizar incidencia
    static async actualizar(id, datosActualizados) {
        try {
            const camposPermitidos = ['titulo', 'descripcion', 'estado', 'fechaResolucion'];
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

            const consulta = `UPDATE incidencias SET ${camposParaActualizar.join(', ')} WHERE id = ?`;
            await pool.execute(consulta, valores);

            return await this.buscarPorId(id);
        } catch (error) {
            throw new Error(`Error al actualizar incidencia: ${error.message}`);
        }
    }

    // Cambiar estado de incidencia
    static async cambiarEstado(id, estado) {
        try {
            let fechaResolucion = null;
            if (estado === 'resuelto') {
                fechaResolucion = new Date();
            }

            await pool.execute(
                `UPDATE incidencias SET estado = ?, fechaResolucion = ? WHERE id = ?`,
                [estado, fechaResolucion, id]
            );

            return await this.buscarPorId(id);
        } catch (error) {
            throw new Error(`Error al cambiar estado de incidencia: ${error.message}`);
        }
    }

    // Eliminar incidencia
    static async eliminar(id) {
        try {
            const [resultado] = await pool.execute(
                `DELETE FROM incidencias WHERE id = ?`,
                [id]
            );

            return resultado.affectedRows > 0;
        } catch (error) {
            throw new Error(`Error al eliminar incidencia: ${error.message}`);
        }
    }


    // AGREGAR AL MODELO Incidencia (después del método obtenerPorPlanta)

// Obtener incidencias por planta y rango de fechas - NUEVO MÉTODO
static async obtenerPorPlantaYRangoFechas(plantId, fechaInicio, fechaFin) {
    try {
        const query = `
            SELECT i.*, ta.nombre as tecnicoAsignadoNombre, u.nombre as usuarioNombre, p.nombre as plantaNombre 
            FROM incidencias i 
            LEFT JOIN users u ON i.userId = u.id
            LEFT JOIN users ta ON i.tecnicoAsignadoId = ta.id 
            LEFT JOIN plants p ON i.plantId = p.id 
            WHERE i.plantId = ? 
            AND i.fechaReporte BETWEEN ? AND ?
            ORDER BY i.fechaReporte DESC
        `;
        
        const parametros = [plantId, fechaInicio, fechaFin];
        
        logger.log('🔍 [MODEL] Query obtenerPorPlantaYRangoFechas:', { 
            query, 
            plantId, 
            fechaInicio: fechaInicio.toISOString(), 
            fechaFin: fechaFin.toISOString() 
        });
        
        const [incidencias] = await pool.execute(query, parametros);

        logger.log('📊 [MODEL] Incidencias encontradas:', incidencias.length);
        
        return incidencias.map(incidencia => new Incidencia(incidencia));
    } catch (error) {
        throw new Error(`Error al obtener incidencias por planta y rango de fechas: ${error.message}`);
    }
}






    ////////////nuevos metodos para dashboard


static async obtenerRecientes(limite = 10, filtros = {}) {
    try {
        logger.log('🔄 [INCIDENCIA MODEL] Obteniendo incidencias recientes - Filtros:', filtros);
        
        const limiteNum = enteroAcotado(limite, 10);
        
        let whereClause = '';
        const parametros = [];
        
        // ✅ NUEVO: Filtrar por plantaIds
        if (filtros.plantaIds && filtros.plantaIds.length > 0) {
            const placeholders = filtros.plantaIds.map(() => '?').join(',');
            whereClause = ` WHERE i.plantId IN (${placeholders})`;
            parametros.push(...filtros.plantaIds);
        }
        
        const query = `
            SELECT i.*, ta.nombre as tecnicoAsignadoNombre, u.nombre as usuarioNombre, p.nombre as plantaNombre 
            FROM incidencias i 
            LEFT JOIN users u ON i.userId = u.id
            LEFT JOIN users ta ON i.tecnicoAsignadoId = ta.id 
            LEFT JOIN plants p ON i.plantId = p.id 
            ${whereClause}
            ORDER BY i.fechaReporte DESC 
            LIMIT ${limiteNum}
        `;
        
        logger.log('🔍 [INCIDENCIA MODEL] Query obtenerRecientes:', { query, parametros });
        
        const [incidencias] = await pool.execute(query, parametros);

        logger.log('✅ [INCIDENCIA MODEL] Incidencias recientes obtenidas:', incidencias.length);
        
        return incidencias.map(incidencia => new Incidencia(incidencia));
    } catch (error) {
        console.error('❌ [INCIDENCIA MODEL] Error en obtenerRecientes:', error);
        throw new Error(`Error obteniendo incidencias recientes: ${error.message}`);
    }
}

static async obtenerResumenDashboard(filtros = {}) {
    try {
        logger.log('📊 [INCIDENCIA MODEL] Obteniendo resumen para dashboard - Filtros:', filtros);
        
        let whereClause = '';
        const parametros = [];
        
        // ✅ NUEVO: Filtrar por plantaIds
        if (filtros.plantaIds && filtros.plantaIds.length > 0) {
            const placeholders = filtros.plantaIds.map(() => '?').join(',');
            whereClause = ` WHERE i.plantId IN (${placeholders})`;
            parametros.push(...filtros.plantaIds);
        }
        
        const [resumen] = await pool.execute(`
            SELECT 
                estado,
                COUNT(*) as cantidad
            FROM incidencias i
            ${whereClause}
            GROUP BY estado
            ORDER BY 
                CASE estado 
                    WHEN 'pendiente' THEN 1
                    WHEN 'en_progreso' THEN 2  
                    WHEN 'resuelto' THEN 3
                END
        `, parametros);

        const [recientes] = await pool.execute(`
            SELECT i.*, ta.nombre as tecnicoAsignadoNombre, p.nombre as plantaNombre
            FROM incidencias i
            LEFT JOIN plants p ON i.plantId = p.id
            LEFT JOIN users ta ON i.tecnicoAsignadoId = ta.id
            ${whereClause}
            ORDER BY i.fechaReporte DESC
            LIMIT 5
        `, parametros);

        logger.log('✅ [INCIDENCIA MODEL] Resumen dashboard obtenido');
        
        return {
            porEstado: resumen.reduce((acc, item) => {
                acc[item.estado] = parseInt(item.cantidad) || 0;
                return acc;
            }, {}),
            recientes: recientes.map(incidencia => new Incidencia(incidencia))
        };
        
    } catch (error) {
        console.error('❌ [INCIDENCIA MODEL] Error en obtenerResumenDashboard:', error);
        throw new Error(`Error obteniendo resumen dashboard: ${error.message}`);
    }
}

static async obtenerEstadisticasPorPlanta(filtros = {}) {
    try {
        logger.log('📈 [INCIDENCIA MODEL] Obteniendo estadísticas por planta - Filtros:', filtros);
        
        let whereClause = '';
        const parametros = [];
        
        // ✅ NUEVO: Filtrar por plantaIds
        if (filtros.plantaIds && filtros.plantaIds.length > 0) {
            const placeholders = filtros.plantaIds.map(() => '?').join(',');
            whereClause = ` WHERE p.id IN (${placeholders})`;
            parametros.push(...filtros.plantaIds);
        }
        
        const [estadisticas] = await pool.execute(`
            SELECT 
                p.id,
                p.nombre as plantaNombre,
                COUNT(i.id) as totalIncidencias,
                COUNT(CASE WHEN i.estado = 'pendiente' THEN 1 END) as pendientes,
                COUNT(CASE WHEN i.estado = 'en_progreso' THEN 1 END) as enProgreso,
                COUNT(CASE WHEN i.estado = 'resuelto' THEN 1 END) as resueltas
            FROM plants p
            LEFT JOIN incidencias i ON p.id = i.plantId
            ${whereClause}
            GROUP BY p.id, p.nombre
            ORDER BY totalIncidencias DESC
        `, parametros);

        logger.log('✅ [INCIDENCIA MODEL] Estadísticas por planta obtenidas');
        
        return estadisticas.map(estadistica => ({
            plantaId: estadistica.id,
            plantaNombre: estadistica.plantaNombre,
            totalIncidencias: parseInt(estadistica.totalIncidencias) || 0,
            pendientes: parseInt(estadistica.pendientes) || 0,
            enProgreso: parseInt(estadistica.enProgreso) || 0,
            resueltas: parseInt(estadistica.resueltas) || 0
        }));
        
    } catch (error) {
        console.error('❌ [INCIDENCIA MODEL] Error en obtenerEstadisticasPorPlanta:', error);
        throw new Error(`Error obteniendo estadísticas por planta: ${error.message}`);
    }
}


// Sin opciones NO trae los bytes de las fotos (datos_imagen): cada foto lleva
// una url para pedirla aparte. Solo el PDF necesita las imágenes
// ({ conImagenes: true }); meterlas en el JSON llegó a tumbar el servidor (512 MB).
static async buscarCompletaPorId(id, { conImagenes = false } = {}) {
    try {
        const [incidencias] = await pool.execute(
            `SELECT i.*, ta.nombre as tecnicoAsignadoNombre, u.nombre as usuarioNombre, p.nombre as plantaNombre 
             FROM incidencias i 
             LEFT JOIN users u ON i.userId = u.id
             LEFT JOIN users ta ON i.tecnicoAsignadoId = ta.id 
             LEFT JOIN plants p ON i.plantId = p.id 
             WHERE i.id = ?`,
            [id]
        );

        if (incidencias.length === 0) {
            return null;
        }

        const incidencia = new Incidencia(incidencias[0]);
        
        // ✅ CORREGIDO: Usar incidencia_id (con guión bajo)
        const columnaImagen = conImagenes ? 'datos_imagen' : 'LENGTH(datos_imagen) AS bytes';
        const [fotos] = await pool.execute(
            `SELECT id, tipo, ruta_archivo, descripcion, created_at${conImagenes ? ', datos_imagen' : ''}
             FROM incidencia_fotos 
             WHERE incidencia_id = ?
             ORDER BY tipo, created_at`,
            [id]
        );
        // ruta_archivo apuntaba a /uploads/... (disco temporal, no existe en Render):
        // la foto se sirve desde la BD en la misma url
        incidencia.fotos = fotos.map((foto) => {
            const url = `/api/incidencias/${id}/fotos/${foto.id}`;
            return { ...foto, ruta_archivo: url, url };
        });
        
        // ✅ CORREGIDO: Usar incidencia_id (con guión bajo)
        const [materiales] = await pool.execute(
            `SELECT * FROM incidencia_materiales 
             WHERE incidencia_id = ?  -- ✅ CAMBIADO: incidenciaId → incidencia_id
             ORDER BY created_at`,
            [id]
        );
        incidencia.materiales = materiales;

        return incidencia;
    } catch (error) {
        throw new Error(`Error al buscar incidencia completa: ${error.message}`);
    }
}

    // Bytes de una foto (para GET /incidencias/:id/fotos/:fotoId) y el autor de la incidencia
    static async obtenerFoto(incidenciaId, fotoId) {
        try {
            const [filas] = await pool.execute(
                `SELECT f.datos_imagen, i.userId
                 FROM incidencia_fotos f
                 INNER JOIN incidencias i ON i.id = f.incidencia_id
                 WHERE f.id = ? AND f.incidencia_id = ?`,
                [fotoId, incidenciaId]
            );
            return filas[0] || null;
        } catch (error) {
            throw new Error(`Error al obtener foto: ${error.message}`);
        }
    }

    // ✅ NUEVO: Subir fotos a incidencia
 static async subirFotos(incidenciaId, fotosData) {
    try {
        const fotosInsertadas = [];
        
        for (const foto of fotosData) {
            logger.log('📸 [MODEL DEBUG] Insertando foto:', {
                incidenciaId,
                tipo: foto.tipo,
                ruta_archivo: foto.ruta_archivo,
                descripcion: foto.descripcion,
                tieneDatosImagen: !!foto.datos_imagen,
                datosImagenTipo: typeof foto.datos_imagen
            });

            const [resultado] = await pool.execute(
                `INSERT INTO incidencia_fotos (incidencia_id, tipo, ruta_archivo, descripcion, datos_imagen) 
                 VALUES (?, ?, ?, ?, ?)`,
                [
                    incidenciaId, 
                    foto.tipo, 
                    foto.ruta_archivo, 
                    foto.descripcion || '',
                    foto.datos_imagen // ✅ Asegúrate de que esto no sea undefined
                ]
            );
            
            const url = `/api/incidencias/${incidenciaId}/fotos/${resultado.insertId}`;
            fotosInsertadas.push({
                id: resultado.insertId,
                tipo: foto.tipo,
                ruta_archivo: url,
                descripcion: foto.descripcion,
                url
            });
        }
        
        return fotosInsertadas;
    } catch (error) {
        console.error('❌ [MODEL ERROR] Error en subirFotos:', error);
        throw new Error(`Error al subir fotos: ${error.message}`);
    }
}

    // ✅ NUEVO: Agregar materiales a incidencia
    static async agregarMateriales(incidenciaId, materiales) {
        try {
            const materialesInsertados = [];
            
            for (const material of materiales) {
                const [resultado] = await pool.execute(
                    `INSERT INTO incidencia_materiales (incidencia_id, material_nombre, cantidad, unidad, costo) 
                     VALUES (?, ?, ?, ?, ?)`,
                    [
                        incidenciaId,
                        material.nombre,
                        material.cantidad,
                        material.unidad,
                        material.costo || 0
                    ]
                );
                materialesInsertados.push({
                    id: resultado.insertId,
                    ...material
                });
            }
            
            return materialesInsertados;
        } catch (error) {
            throw new Error(`Error al agregar materiales: ${error.message}`);
        }
    }

    // ✅ NUEVO: Completar incidencia con resumen
static async completarIncidencia(id, datosCompletar) {
    try {
        const { resumenTrabajo, materiales = [], tecnicoId = null } = datosCompletar;
        
        logger.log('🔄 [MODEL] Completando incidencia:', { id, datosCompletar });
   
        const [result] = await pool.execute(
            `UPDATE incidencias 
             SET estado = 'resuelto', 
                 fechaResolucion = NOW(),
                 resumenTrabajo = ?,
                 tecnico_completo_id = ?
             WHERE id = ?`,
            [resumenTrabajo, tecnicoId, id]
        );

        logger.log('✅ [MODEL] Incidencia actualizada:', result.affectedRows);

        // Agregar materiales si existen
        if (materiales && materiales.length > 0) {
            logger.log('📦 [MODEL] Agregando materiales:', materiales.length);
            await this.agregarMateriales(id, materiales);
        }

        // ✅ Devolver la incidencia básica en lugar de la "completa"
        return await this.buscarPorId(id);
    } catch (error) {
        console.error('❌ [MODEL] Error en completarIncidencia:', error);
        throw new Error(`Error al completar incidencia: ${error.message}`);
    }
}

    // ✅ NUEVO: Obtener estadísticas para reporte
    static async obtenerEstadisticasReporte(incidenciaId) {
        try {
            const [estadisticas] = await pool.execute(`
                SELECT 
                    i.*,
                    p.nombre as planta_nombre,
                    p.ubicacion as planta_ubicacion,
                    u.nombre as usuario_reporte_nombre,
                    ut.nombre as tecnico_completo_nombre,
                    (SELECT COUNT(*) FROM incidencia_fotos WHERE incidencia_id = ? AND tipo = 'antes') as fotos_antes,
                    (SELECT COUNT(*) FROM incidencia_fotos WHERE incidencia_id = ? AND tipo = 'despues') as fotos_despues,
                    (SELECT COUNT(*) FROM incidencia_materiales WHERE incidencia_id = ?) as total_materiales,
                    (SELECT SUM(cantidad * costo) FROM incidencia_materiales WHERE incidencia_id = ?) as costo_total_materiales
                FROM incidencias i
                LEFT JOIN plants p ON i.plantId = p.id
                LEFT JOIN users u ON i.userId = u.id
                LEFT JOIN users ta ON i.tecnicoAsignadoId = ta.id
                LEFT JOIN users ut ON i.tecnico_completo_id = ut.id
                WHERE i.id = ?
            `, [incidenciaId, incidenciaId, incidenciaId, incidenciaId, incidenciaId]);

            if (estadisticas.length === 0) {
                return null;
            }

            return estadisticas[0];
        } catch (error) {
            throw new Error(`Error al obtener estadísticas: ${error.message}`);
        }
    }


    // ✅ NUEVO: Eliminar fotos de incidencia
    static async eliminarFoto(fotoId, incidenciaId) {
        try {
            const [resultado] = await pool.execute(
                `DELETE FROM incidencia_fotos WHERE id = ? AND incidencia_id = ?`,
                [fotoId, incidenciaId]
            );
            return resultado.affectedRows > 0;
        } catch (error) {
            throw new Error(`Error al eliminar foto: ${error.message}`);
        }
    }

    // ✅ NUEVO: Eliminar material de incidencia
    static async eliminarMaterial(materialId, incidenciaId) {
        try {
            const [resultado] = await pool.execute(
                `DELETE FROM incidencia_materiales WHERE id = ? AND incidencia_id = ?`,
                [materialId, incidenciaId]
            );
            return resultado.affectedRows > 0;
        } catch (error) {
            throw new Error(`Error al eliminar material: ${error.message}`);
        }
    }


} 
