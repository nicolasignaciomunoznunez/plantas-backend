import { pool } from "../db/connectDB.js";
import { enteroAcotado } from "../utils/paginacion.js";
import { SolicitudCotizacion } from "./solicitudCotizacionModel.js";

export const TASA_IVA = 19;

// Montos en pesos enteros: subtotal por ítem, neto = suma, IVA redondeado, total = neto + IVA
export const calcularTotales = (items, tasaIva = TASA_IVA) => {
    const conSubtotal = items.map((item, i) => {
        const cantidad = Math.round(Number(item.cantidad) * 100) / 100;
        const precioUnitario = Math.round(Number(item.precio_unitario));
        return {
            orden: i + 1,
            descripcion: String(item.descripcion).trim(),
            cantidad,
            unidad: String(item.unidad).trim(),
            precio_unitario: precioUnitario,
            subtotal: Math.round(cantidad * precioUnitario)
        };
    });
    const neto = conSubtotal.reduce((suma, item) => suma + item.subtotal, 0);
    const iva = Math.round(neto * Number(tasaIva) / 100);
    return { items: conSubtotal, neto, iva, total: neto + iva };
};

const SELECT_BASE = `
    SELECT c.*, p.nombre AS plantaNombre, u.nombre AS creadoPorNombre
    FROM cotizaciones c
    LEFT JOIN plants p ON p.id = c.plantId
    LEFT JOIN users u ON u.id = c.creadoPor`;

export class Cotizacion {
    constructor(fila) {
        this.id = fila.id;
        this.numero = fila.numero;
        this.plantId = fila.plantId;
        this.plantaNombre = fila.plantaNombre;
        this.clienteId = fila.clienteId;
        this.clienteNombre = fila.clienteNombre;
        this.clienteEmail = fila.clienteEmail;
        this.creadoPor = fila.creadoPor;
        this.creadoPorNombre = fila.creadoPorNombre;
        this.titulo = fila.titulo;
        this.descripcion = fila.descripcion;
        this.condiciones = fila.condiciones;
        this.destino = fila.destino;
        this.tipoMantenimiento = fila.tipoMantenimiento;
        this.estado = fila.estado;
        this.validezDias = fila.validezDias;
        this.fechaEnvio = fila.fechaEnvio;
        this.fechaVencimiento = fila.fechaVencimiento;
        this.tasaIva = Number(fila.tasaIva);
        this.neto = Number(fila.neto);
        this.iva = Number(fila.iva);
        this.total = Number(fila.total);
        this.fechaRespuesta = fila.fechaRespuesta;
        this.respuestaVia = fila.respuestaVia;
        this.motivoRechazo = fila.motivoRechazo;
        this.incidenciaId = fila.incidenciaId;
        this.mantenimientoId = fila.mantenimientoId;
        this.createdAt = fila.createdAt;
        this.updatedAt = fila.updatedAt;
        this.items = fila.items || [];
    }

    // Vista para el link público: sin datos internos (creador, token, ids de usuarios)
    vistaPublica() {
        const { creadoPor, creadoPorNombre, clienteId, ...resto } = this;
        return resto;
    }

    // Las enviadas cuya validez pasó quedan vencidas (se llama antes de leer)
    static async marcarVencidas() {
        try {
            await pool.execute(
                `UPDATE cotizaciones SET estado = 'vencida'
                 WHERE estado = 'enviada' AND fechaVencimiento IS NOT NULL AND fechaVencimiento < NOW()`
            );
        } catch (error) {
            throw new Error(`Error al marcar cotizaciones vencidas: ${error.message}`);
        }
    }

    // Siguiente número correlativo del año (COT-2026-0001), atómico con LAST_INSERT_ID
    static async siguienteNumero(conexion) {
        const anio = new Date().getFullYear();
        await conexion.execute(
            `INSERT INTO cotizacion_numeracion (anio, ultimo) VALUES (?, LAST_INSERT_ID(1))
             ON DUPLICATE KEY UPDATE ultimo = LAST_INSERT_ID(ultimo + 1)`,
            [anio]
        );
        const [[{ n }]] = await conexion.query(`SELECT LAST_INSERT_ID() AS n`);
        return `COT-${anio}-${String(n).padStart(4, '0')}`;
    }

    static async insertarItems(conexion, cotizacionId, items) {
        for (const item of items) {
            await conexion.execute(
                `INSERT INTO cotizacion_items (cotizacion_id, orden, descripcion, cantidad, unidad, precio_unitario, subtotal)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [cotizacionId, item.orden, item.descripcion, item.cantidad, item.unidad, item.precio_unitario, item.subtotal]
            );
        }
    }

    // Crea la cotización en borrador con sus ítems y totales
    static async crear(datos) {
        const conexion = await pool.getConnection();
        try {
            await conexion.beginTransaction();
            const numero = await this.siguienteNumero(conexion);
            const { items, neto, iva, total } = calcularTotales(datos.items, TASA_IVA);
            const [resultado] = await conexion.execute(
                `INSERT INTO cotizaciones
                 (numero, plantId, clienteId, clienteNombre, clienteEmail, creadoPor, titulo, descripcion,
                  condiciones, destino, tipoMantenimiento, validezDias, tasaIva, neto, iva, total)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    numero, datos.plantId, datos.clienteId ?? null, datos.clienteNombre, datos.clienteEmail,
                    datos.creadoPor, datos.titulo, datos.descripcion ?? null, datos.condiciones ?? null,
                    datos.destino, datos.tipoMantenimiento ?? null, datos.validezDias, TASA_IVA, neto, iva, total
                ]
            );
            await this.insertarItems(conexion, resultado.insertId, items);

            // Si responde a una solicitud del cliente, la marca como cotizada en la misma transacción
            if (datos.solicitudId) {
                const atendida = await SolicitudCotizacion.atender(datos.solicitudId, {
                    estado: 'cotizada', cotizacionId: resultado.insertId, atendidaPor: datos.creadoPor
                }, conexion);
                if (!atendida) {
                    const error = new Error('La solicitud ya fue atendida');
                    error.codigo = 'SOLICITUD_ATENDIDA';
                    throw error;
                }
            }

            await conexion.commit();
            return await this.buscarPorId(resultado.insertId);
        } catch (error) {
            await conexion.rollback();
            if (error.codigo) throw error;
            throw new Error(`Error al crear cotización: ${error.message}`);
        } finally {
            conexion.release();
        }
    }

    // Actualiza un borrador; si vienen ítems, los reemplaza y recalcula totales
    static async actualizar(id, datos) {
        const camposPermitidos = [
            'plantId', 'clienteId', 'clienteNombre', 'clienteEmail', 'titulo', 'descripcion',
            'condiciones', 'destino', 'tipoMantenimiento', 'validezDias'
        ];
        const conexion = await pool.getConnection();
        try {
            await conexion.beginTransaction();
            const campos = [];
            const valores = [];
            for (const campo of camposPermitidos) {
                if (datos[campo] !== undefined) {
                    campos.push(`${campo} = ?`);
                    valores.push(datos[campo]);
                }
            }
            if (Array.isArray(datos.items)) {
                const [[actual]] = await conexion.execute(`SELECT tasaIva FROM cotizaciones WHERE id = ?`, [id]);
                const { items, neto, iva, total } = calcularTotales(datos.items, actual.tasaIva);
                campos.push('neto = ?', 'iva = ?', 'total = ?');
                valores.push(neto, iva, total);
                await conexion.execute(`DELETE FROM cotizacion_items WHERE cotizacion_id = ?`, [id]);
                await this.insertarItems(conexion, id, items);
            }
            if (campos.length > 0) {
                await conexion.execute(
                    `UPDATE cotizaciones SET ${campos.join(', ')} WHERE id = ? AND estado = 'borrador'`,
                    [...valores, id]
                );
            }
            await conexion.commit();
            return await this.buscarPorId(id);
        } catch (error) {
            await conexion.rollback();
            throw new Error(`Error al actualizar cotización: ${error.message}`);
        } finally {
            conexion.release();
        }
    }

    static async obtenerItems(cotizacionId) {
        const [items] = await pool.execute(
            `SELECT id, orden, descripcion, cantidad, unidad, precio_unitario, subtotal
             FROM cotizacion_items WHERE cotizacion_id = ? ORDER BY orden, id`,
            [cotizacionId]
        );
        return items.map((i) => ({
            ...i,
            cantidad: Number(i.cantidad),
            precio_unitario: Number(i.precio_unitario),
            subtotal: Number(i.subtotal)
        }));
    }

    static async buscarPorId(id) {
        try {
            const [filas] = await pool.execute(`${SELECT_BASE} WHERE c.id = ?`, [id]);
            if (filas.length === 0) return null;
            return new Cotizacion({ ...filas[0], items: await this.obtenerItems(id) });
        } catch (error) {
            throw new Error(`Error al buscar cotización: ${error.message}`);
        }
    }

    static async buscarPorTokenHash(tokenHash) {
        try {
            const [filas] = await pool.execute(`${SELECT_BASE} WHERE c.tokenHash = ?`, [tokenHash]);
            if (filas.length === 0) return null;
            return new Cotizacion({ ...filas[0], items: await this.obtenerItems(filas[0].id) });
        } catch (error) {
            throw new Error(`Error al buscar cotización: ${error.message}`);
        }
    }

    // Listado. filtros: plantaIds (admin, técnico), cliente { id, email } (solo las suyas y ya enviadas),
    // sinBorradores (técnico), estado, plantId
    static async obtenerTodas(limite = 50, pagina = 1, filtros = {}) {
        try {
            const condiciones = [];
            const valores = [];
            if (filtros.plantaIds && filtros.plantaIds.length > 0) {
                condiciones.push(`c.plantId IN (${filtros.plantaIds.map(() => '?').join(', ')})`);
                valores.push(...filtros.plantaIds);
            }
            if (filtros.cliente) {
                condiciones.push(`(c.clienteId = ? OR c.clienteEmail = ?)`, `c.estado <> 'borrador'`);
                valores.push(filtros.cliente.id, filtros.cliente.email);
            }
            if (filtros.sinBorradores) condiciones.push(`c.estado <> 'borrador'`);
            if (filtros.estado) {
                condiciones.push(`c.estado = ?`);
                valores.push(filtros.estado);
            }
            if (filtros.plantId) {
                condiciones.push(`c.plantId = ?`);
                valores.push(filtros.plantId);
            }
            const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
            const limiteSeguro = enteroAcotado(limite, 50);
            const offset = (enteroAcotado(pagina, 1, 1, 100000) - 1) * limiteSeguro;

            const [filas] = await pool.execute(
                `${SELECT_BASE} ${where} ORDER BY c.createdAt DESC, c.id DESC LIMIT ${limiteSeguro} OFFSET ${offset}`,
                valores
            );
            const [[{ total }]] = await pool.execute(`SELECT COUNT(*) AS total FROM cotizaciones c ${where}`, valores);
            return { cotizaciones: filas.map((f) => new Cotizacion(f)), total: Number(total) };
        } catch (error) {
            throw new Error(`Error al obtener cotizaciones: ${error.message}`);
        }
    }

    // Marca como enviada, guarda el hash del token del link y fija el vencimiento
    static async marcarEnviada(id, tokenHash) {
        try {
            const [resultado] = await pool.execute(
                `UPDATE cotizaciones
                 SET estado = 'enviada', tokenHash = ?, fechaEnvio = NOW(),
                     fechaVencimiento = DATE_ADD(NOW(), INTERVAL validezDias DAY)
                 WHERE id = ? AND estado IN ('borrador', 'enviada', 'vencida')`,
                [tokenHash, id]
            );
            return resultado.affectedRows > 0;
        } catch (error) {
            throw new Error(`Error al enviar cotización: ${error.message}`);
        }
    }

    // Aprueba o rechaza en una transacción. Al aprobar crea el trabajo (incidencia o
    // mantenimiento pendiente) con los ítems como materiales. Devuelve
    // { ok: true, cotizacion } o { ok: false, motivo } si ya no estaba pendiente de respuesta.
    static async responder(id, { aprobar, motivoRechazo = null, respondidoPor = null, via, ip = null }) {
        const conexion = await pool.getConnection();
        try {
            await conexion.beginTransaction();
            const [[c]] = await conexion.execute(
                `SELECT *, (fechaVencimiento IS NOT NULL AND fechaVencimiento < NOW()) AS expirada
                 FROM cotizaciones WHERE id = ? FOR UPDATE`,
                [id]
            );
            if (!c) {
                await conexion.rollback();
                return { ok: false, motivo: 'no_existe' };
            }
            if (c.estado === 'enviada' && c.expirada) {
                await conexion.execute(`UPDATE cotizaciones SET estado = 'vencida' WHERE id = ?`, [id]);
                await conexion.commit();
                return { ok: false, motivo: 'vencida' };
            }
            if (c.estado !== 'enviada') {
                await conexion.rollback();
                return { ok: false, motivo: c.estado };
            }

            let incidenciaId = null;
            let mantenimientoId = null;
            if (aprobar) {
                const [items] = await conexion.execute(
                    `SELECT descripcion, cantidad, unidad, precio_unitario FROM cotizacion_items
                     WHERE cotizacion_id = ? ORDER BY orden, id`,
                    [id]
                );
                const descripcion = [
                    `Trabajo aprobado en la cotización ${c.numero}.`,
                    c.descripcion || ''
                ].filter(Boolean).join('\n\n');

                if (c.destino === 'mantenimiento') {
                    // Sin técnico asignado todavía: queda a nombre de quien creó la cotización
                    const [r] = await conexion.execute(
                        `INSERT INTO mantenimientos (plantId, userId, tipo, descripcion, fechaProgramada, estado)
                         VALUES (?, ?, ?, ?, NOW(), 'pendiente')`,
                        [c.plantId, c.creadoPor, c.tipoMantenimiento || 'correctivo', `${c.titulo}\n\n${descripcion}`]
                    );
                    mantenimientoId = r.insertId;
                    for (const item of items) {
                        await conexion.execute(
                            `INSERT INTO mantenimiento_materiales (mantenimiento_id, material_nombre, cantidad, unidad, costo)
                             VALUES (?, ?, ?, ?, ?)`,
                            [mantenimientoId, item.descripcion, item.cantidad, item.unidad, item.precio_unitario]
                        );
                    }
                } else {
                    // A nombre del cliente si tiene cuenta (así la ve en sus incidencias)
                    const [r] = await conexion.execute(
                        `INSERT INTO incidencias (plantId, userId, titulo, descripcion, estado)
                         VALUES (?, ?, ?, ?, 'pendiente')`,
                        [c.plantId, c.clienteId || c.creadoPor, c.titulo, descripcion]
                    );
                    incidenciaId = r.insertId;
                    for (const item of items) {
                        await conexion.execute(
                            `INSERT INTO incidencia_materiales (incidencia_id, material_nombre, cantidad, unidad, costo)
                             VALUES (?, ?, ?, ?, ?)`,
                            [incidenciaId, item.descripcion, item.cantidad, item.unidad, item.precio_unitario]
                        );
                    }
                }
            }

            await conexion.execute(
                `UPDATE cotizaciones
                 SET estado = ?, fechaRespuesta = NOW(), respondidoPor = ?, respuestaVia = ?, respuestaIp = ?,
                     motivoRechazo = ?, incidenciaId = ?, mantenimientoId = ?
                 WHERE id = ?`,
                [
                    aprobar ? 'aprobada' : 'rechazada', respondidoPor, via, ip,
                    aprobar ? null : motivoRechazo, incidenciaId, mantenimientoId, id
                ]
            );
            await conexion.commit();
            return { ok: true, cotizacion: await this.buscarPorId(id) };
        } catch (error) {
            await conexion.rollback();
            throw new Error(`Error al responder cotización: ${error.message}`);
        } finally {
            conexion.release();
        }
    }

    static async eliminar(id) {
        try {
            const [resultado] = await pool.execute(
                `DELETE FROM cotizaciones WHERE id = ? AND estado <> 'aprobada'`,
                [id]
            );
            return resultado.affectedRows > 0;
        } catch (error) {
            throw new Error(`Error al eliminar cotización: ${error.message}`);
        }
    }
}
