import { pool } from "../db/connectDB.js";

// Tokens de Expo Push de los teléfonos con la app móvil
export class DispositivoPush {
    // Registra el token para el usuario. Si el token ya existía (mismo teléfono,
    // quizá con otra cuenta), pasa a este usuario: así un teléfono no recibe
    // avisos de la cuenta anterior.
    static async registrar(usuarioId, token, plataforma = null) {
        try {
            await pool.execute(
                `INSERT INTO dispositivos_push (usuario_id, token, plataforma)
                 VALUES (?, ?, ?)
                 ON DUPLICATE KEY UPDATE usuario_id = VALUES(usuario_id),
                                         plataforma = VALUES(plataforma),
                                         updatedAt = CURRENT_TIMESTAMP`,
                [usuarioId, token, plataforma]
            );
        } catch (error) {
            throw new Error(`Error al registrar dispositivo: ${error.message}`);
        }
    }

    // Borra el token solo si es del usuario. Devuelve true si borró algo.
    static async eliminar(usuarioId, token) {
        try {
            const [resultado] = await pool.execute(
                `DELETE FROM dispositivos_push WHERE usuario_id = ? AND token = ?`,
                [usuarioId, token]
            );
            return resultado.affectedRows > 0;
        } catch (error) {
            throw new Error(`Error al eliminar dispositivo: ${error.message}`);
        }
    }

    // [{ usuarioId, token }] de los usuarios indicados
    static async obtenerTokensDeUsuarios(usuarioIds = []) {
        const ids = [...new Set(usuarioIds.map(Number).filter(Number.isInteger))];
        if (!ids.length) return [];
        try {
            const marcadores = ids.map(() => '?').join(', ');
            const [filas] = await pool.execute(
                `SELECT usuario_id AS usuarioId, token FROM dispositivos_push WHERE usuario_id IN (${marcadores})`,
                ids
            );
            return filas;
        } catch (error) {
            throw new Error(`Error al obtener dispositivos: ${error.message}`);
        }
    }

    // Tokens que Expo dio por no registrados (app desinstalada, permisos quitados)
    static async eliminarTokens(tokens = []) {
        if (!tokens.length) return 0;
        try {
            const marcadores = tokens.map(() => '?').join(', ');
            const [resultado] = await pool.execute(
                `DELETE FROM dispositivos_push WHERE token IN (${marcadores})`,
                tokens
            );
            return resultado.affectedRows;
        } catch (error) {
            throw new Error(`Error al eliminar dispositivos: ${error.message}`);
        }
    }
}
