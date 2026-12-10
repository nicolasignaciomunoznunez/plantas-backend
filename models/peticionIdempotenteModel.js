import { pool } from "../db/connectDB.js";

// Respuestas guardadas por Idempotency-Key (ver middlewares/idempotencia.js)
export class PeticionIdempotente {
    // Intenta reservar la clave. Devuelve { id, nueva: true } si quedó reservada
    // para esta petición, o la fila existente ({ nueva: false, ... }) si ya se había usado.
    static async reservar(usuarioId, clave, ruta) {
        try {
            const [resultado] = await pool.execute(
                `INSERT INTO peticiones_idempotentes (usuario_id, clave, ruta) VALUES (?, ?, ?)`,
                [usuarioId, clave, ruta]
            );
            return { id: resultado.insertId, nueva: true };
        } catch (error) {
            if (error.code !== "ER_DUP_ENTRY") {
                throw new Error(`Error al reservar Idempotency-Key: ${error.message}`);
            }
            const [filas] = await pool.execute(
                `SELECT id, ruta, estado, codigo, respuesta,
                        TIMESTAMPDIFF(SECOND, createdAt, NOW()) AS segundos
                 FROM peticiones_idempotentes WHERE usuario_id = ? AND clave = ?`,
                [usuarioId, clave]
            );
            // Pudo borrarse entre el INSERT y el SELECT: se reintenta una vez
            if (!filas.length) return this.reservar(usuarioId, clave, ruta);
            return { ...filas[0], nueva: false };
        }
    }

    static async completar(id, codigo, respuesta) {
        await pool.execute(
            `UPDATE peticiones_idempotentes SET estado = 'completada', codigo = ?, respuesta = ? WHERE id = ?`,
            [codigo, respuesta, id]
        );
    }

    // Borra una reserva que no se completó (para que el cliente pueda reintentar)
    static async liberar(id) {
        await pool.execute(
            `DELETE FROM peticiones_idempotentes WHERE id = ? AND estado = 'en_proceso'`,
            [id]
        );
    }

    // Claves con más de 24 horas
    static async limpiarVencidas() {
        await pool.execute(
            `DELETE FROM peticiones_idempotentes WHERE createdAt < NOW() - INTERVAL 1 DAY`
        );
    }
}
