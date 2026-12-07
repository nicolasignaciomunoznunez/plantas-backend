import { pool } from "../db/connectDB.js";
import { enteroAcotado } from "../utils/paginacion.js";

const SELECT_BASE = `
    SELECT s.*, p.nombre AS plantaNombre, u.nombre AS clienteNombre, u.email AS clienteEmail,
           c.numero AS cotizacionNumero
    FROM solicitudes_cotizacion s
    LEFT JOIN plants p ON p.id = s.plantId
    LEFT JOIN users u ON u.id = s.clienteId
    LEFT JOIN cotizaciones c ON c.id = s.cotizacionId`;

export class SolicitudCotizacion {
    constructor(fila) {
        this.id = fila.id;
        this.plantId = fila.plantId;
        this.plantaNombre = fila.plantaNombre;
        this.clienteId = fila.clienteId;
        this.clienteNombre = fila.clienteNombre;
        this.clienteEmail = fila.clienteEmail;
        this.titulo = fila.titulo;
        this.descripcion = fila.descripcion;
        this.estado = fila.estado;
        this.cotizacionId = fila.cotizacionId;
        this.cotizacionNumero = fila.cotizacionNumero;
        this.motivoDescarte = fila.motivoDescarte;
        this.fechaAtencion = fila.fechaAtencion;
        this.createdAt = fila.createdAt;
    }

    static async crear({ plantId, clienteId, titulo, descripcion }) {
        try {
            const [resultado] = await pool.execute(
                `INSERT INTO solicitudes_cotizacion (plantId, clienteId, titulo, descripcion) VALUES (?, ?, ?, ?)`,
                [plantId, clienteId, titulo, descripcion]
            );
            return await this.buscarPorId(resultado.insertId);
        } catch (error) {
            throw new Error(`Error al crear solicitud de cotización: ${error.message}`);
        }
    }

    static async buscarPorId(id) {
        try {
            const [filas] = await pool.execute(`${SELECT_BASE} WHERE s.id = ?`, [id]);
            return filas.length ? new SolicitudCotizacion(filas[0]) : null;
        } catch (error) {
            throw new Error(`Error al buscar solicitud de cotización: ${error.message}`);
        }
    }

    static async contarPendientesDeCliente(clienteId) {
        const [[{ total }]] = await pool.execute(
            `SELECT COUNT(*) AS total FROM solicitudes_cotizacion WHERE clienteId = ? AND estado = 'pendiente'`,
            [clienteId]
        );
        return Number(total);
    }

    // filtros: plantaIds (admin), clienteId (cliente), estado
    static async obtenerTodas(limite = 100, filtros = {}) {
        try {
            const condiciones = [];
            const valores = [];
            if (filtros.plantaIds && filtros.plantaIds.length > 0) {
                condiciones.push(`s.plantId IN (${filtros.plantaIds.map(() => '?').join(', ')})`);
                valores.push(...filtros.plantaIds);
            }
            if (filtros.clienteId) {
                condiciones.push(`s.clienteId = ?`);
                valores.push(filtros.clienteId);
            }
            if (filtros.estado) {
                condiciones.push(`s.estado = ?`);
                valores.push(filtros.estado);
            }
            const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
            const [filas] = await pool.execute(
                `${SELECT_BASE} ${where} ORDER BY (s.estado = 'pendiente') DESC, s.createdAt DESC, s.id DESC
                 LIMIT ${enteroAcotado(limite, 100)}`,
                valores
            );
            return filas.map((f) => new SolicitudCotizacion(f));
        } catch (error) {
            throw new Error(`Error al obtener solicitudes de cotización: ${error.message}`);
        }
    }

    // Marca la solicitud como cotizada o descartada, solo si sigue pendiente.
    // conexion opcional para usarla dentro de la transacción que crea la cotización.
    static async atender(id, { estado, cotizacionId = null, motivoDescarte = null, atendidaPor }, conexion = pool) {
        try {
            const [resultado] = await conexion.execute(
                `UPDATE solicitudes_cotizacion
                 SET estado = ?, cotizacionId = ?, motivoDescarte = ?, atendidaPor = ?, fechaAtencion = NOW()
                 WHERE id = ? AND estado = 'pendiente'`,
                [estado, cotizacionId, motivoDescarte, atendidaPor, id]
            );
            return resultado.affectedRows > 0;
        } catch (error) {
            throw new Error(`Error al actualizar solicitud de cotización: ${error.message}`);
        }
    }
}
