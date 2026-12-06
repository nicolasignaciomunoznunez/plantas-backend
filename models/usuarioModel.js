import { pool } from "../db/connectDB.js";
import { logger } from "../utils/logger.js";

export class Usuario {
    constructor(usuario) {
        this.id = usuario.id;
        this.nombre = usuario.nombre;
        this.email = usuario.email;
        this.password_hash = usuario.password_hash;
        this.rol = usuario.rol;
        this.isVerified = usuario.isVerified || false;
        this.verificationToken = usuario.verificationToken;
        this.verificationTokenExpiresAt = usuario.verificationTokenExpiresAt;
        this.verificationAttempts = usuario.verificationAttempts || 0;
        this.resetToken = usuario.resetToken;
        this.resetTokenExpiresAt = usuario.resetTokenExpiresAt;
        this.passwordChangedAt = usuario.passwordChangedAt;
        // Segundos Unix calculados en MySQL (misma zona horaria que NOW()), para invalidar JWT antiguos
        this.passwordChangedTs = usuario.passwordChangedTs != null ? Number(usuario.passwordChangedTs) : null;
        this.lastLogin = usuario.lastLogin;
        this.createdAt = usuario.createdAt;
        this.updatedAt = usuario.updatedAt;
    }

    // Crear nuevo usuario
    // verificationTokenHash: SHA-256 del código OTP. La expiración se calcula en MySQL.
    static async crear(datosUsuario) {
        try {
            const [resultado] = await pool.execute(
                `INSERT INTO users (nombre, email, password_hash, rol, verificationToken, verificationTokenExpiresAt, verificationAttempts) 
                 VALUES (?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE), 0)`,
                [
                    datosUsuario.nombre,
                    datosUsuario.email,
                    datosUsuario.password_hash,
                    datosUsuario.rol,
                    datosUsuario.verificationTokenHash,
                    Number(datosUsuario.minutosExpiracion)
                ]
            );

            return await this.buscarPorId(resultado.insertId);
        } catch (error) {
            throw new Error(`Error al crear usuario: ${error.message}`);
        }
    }

    // Buscar usuario por ID
    static async buscarPorId(id) {
        try {
            const [usuarios] = await pool.execute(
                `SELECT *, UNIX_TIMESTAMP(passwordChangedAt) AS passwordChangedTs FROM users WHERE id = ?`,
                [id]
            );

            if (usuarios.length === 0) {
                return null;
            }

            return new Usuario(usuarios[0]);
        } catch (error) {
            throw new Error(`Error al buscar usuario por ID: ${error.message}`);
        }
    }

    // Buscar usuario por email
    static async buscarPorEmail(email) {
        try {
            const [usuarios] = await pool.execute(
                `SELECT * FROM users WHERE email = ?`,
                [email]
            );

            if (usuarios.length === 0) {
                return null;
            }

            return new Usuario(usuarios[0]);
        } catch (error) {
            throw new Error(`Error al buscar usuario por email: ${error.message}`);
        }
    }

    // Consume un intento de verificación de forma atómica.
    // Devuelve true solo si el usuario tiene un código vigente y le quedan intentos;
    // así, peticiones concurrentes no pueden superar el máximo.
    static async consumirIntentoVerificacion(id, maxIntentos) {
        try {
            const [resultado] = await pool.execute(
                `UPDATE users
                 SET verificationAttempts = verificationAttempts + 1
                 WHERE id = ?
                   AND isVerified = FALSE
                   AND verificationToken IS NOT NULL
                   AND verificationTokenExpiresAt > NOW()
                   AND verificationAttempts < ?`,
                [id, Number(maxIntentos)]
            );
            return resultado.affectedRows > 0;
        } catch (error) {
            throw new Error(`Error al registrar intento de verificación: ${error.message}`);
        }
    }

    // Guarda un código de verificación nuevo (hash) y reinicia los intentos.
    // Respeta un tiempo mínimo entre reenvíos; devuelve false si no se actualizó.
    static async renovarTokenVerificacion(id, tokenHash, minutosExpiracion, segundosEntreReenvios) {
        try {
            const segundosMinimos = Number(minutosExpiracion) * 60 - Number(segundosEntreReenvios);
            const [resultado] = await pool.execute(
                `UPDATE users
                 SET verificationToken = ?,
                     verificationTokenExpiresAt = DATE_ADD(NOW(), INTERVAL ? MINUTE),
                     verificationAttempts = 0,
                     updatedAt = CURRENT_TIMESTAMP
                 WHERE id = ?
                   AND isVerified = FALSE
                   AND (verificationTokenExpiresAt IS NULL
                        OR verificationTokenExpiresAt < DATE_ADD(NOW(), INTERVAL ? SECOND))`,
                [tokenHash, Number(minutosExpiracion), id, segundosMinimos]
            );
            return resultado.affectedRows > 0;
        } catch (error) {
            throw new Error(`Error al renovar token de verificación: ${error.message}`);
        }
    }

    // Anula el código pendiente (p. ej. si el email no se pudo enviar): así el usuario
    // puede pedir otro de inmediato sin esperar el tiempo mínimo entre reenvíos.
    static async anularTokenVerificacion(id) {
        try {
            await pool.execute(
                `UPDATE users
                 SET verificationToken = NULL,
                     verificationTokenExpiresAt = NULL,
                     verificationAttempts = 0,
                     updatedAt = CURRENT_TIMESTAMP
                 WHERE id = ? AND isVerified = FALSE`,
                [id]
            );
        } catch (error) {
            throw new Error(`Error al anular token de verificación: ${error.message}`);
        }
    }

    // Buscar usuario por token de restablecimiento (recibe el hash SHA-256 del token)
    static async buscarPorTokenRestablecimiento(tokenHash) {
        try {
            const [usuarios] = await pool.execute(
                `SELECT * FROM users WHERE resetToken = ? AND resetTokenExpiresAt > NOW()`,
                [tokenHash]
            );

            if (usuarios.length === 0) {
                return null;
            }

            return new Usuario(usuarios[0]);
        } catch (error) {
            throw new Error(`Error al buscar usuario por token de restablecimiento: ${error.message}`);
        }
    }

    // Verificar usuario (marcar email como verificado)
    static async verificarUsuario(id) {
        try {
            await pool.execute(
                `UPDATE users 
                 SET isVerified = TRUE, 
                     verificationToken = NULL, 
                     verificationTokenExpiresAt = NULL,
                     verificationAttempts = 0,
                     updatedAt = CURRENT_TIMESTAMP 
                 WHERE id = ?`,
                [id]
            );

            return await this.buscarPorId(id);
        } catch (error) {
            throw new Error(`Error al verificar usuario: ${error.message}`);
        }
    }

    // Actualizar último inicio de sesión
    static async actualizarUltimoInicioSesion(id) {
        try {
            await pool.execute(
                `UPDATE users SET lastLogin = CURRENT_TIMESTAMP WHERE id = ?`,
                [id]
            );
        } catch (error) {
            throw new Error(`Error al actualizar último inicio de sesión: ${error.message}`);
        }
    }

    // Establecer token de restablecimiento
    // Guarda el hash SHA-256 del token; la expiración se calcula en MySQL
    static async establecerTokenRestablecimiento(id, tokenHash, minutosExpiracion) {
        try {
            await pool.execute(
                `UPDATE users 
                 SET resetToken = ?, 
                     resetTokenExpiresAt = DATE_ADD(NOW(), INTERVAL ? MINUTE),
                     updatedAt = CURRENT_TIMESTAMP 
                 WHERE id = ?`,
                [tokenHash, Number(minutosExpiracion), id]
            );
        } catch (error) {
            throw new Error(`Error al establecer token de restablecimiento: ${error.message}`);
        }
    }

    // Actualizar contraseña
    static async actualizarContraseña(id, passwordHash) {
        try {
            await pool.execute(
                `UPDATE users 
                 SET password_hash = ?, 
                     resetToken = NULL, 
                     resetTokenExpiresAt = NULL,
                     passwordChangedAt = NOW(),
                     updatedAt = CURRENT_TIMESTAMP 
                 WHERE id = ?`,
                [passwordHash, id]
            );
        } catch (error) {
            throw new Error(`Error al actualizar contraseña: ${error.message}`);
        }
    }

    // Actualizar perfil de usuario
    static async actualizarPerfil(id, datosActualizados) {
        try {
            // El rol NO va aquí: solo se cambia con actualizarRol (superadmin)
            const camposPermitidos = ['nombre', 'email'];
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

            camposParaActualizar.push('updatedAt = CURRENT_TIMESTAMP');
            valores.push(id);

            const consulta = `UPDATE users SET ${camposParaActualizar.join(', ')} WHERE id = ?`;

            await pool.execute(consulta, valores);

            return await this.buscarPorId(id);
        } catch (error) {
            throw new Error(`Error al actualizar perfil: ${error.message}`);
        }
    }

    // Obtener todos los usuarios (para admin) - MÉTODO CORREGIDO
static async obtenerTodos(limite = 50, pagina = 1, rol = null) {
    try {
        logger.log('🔍 [USUARIO MODEL] obtenerTodos ejecutándose');

        // ✅ VALIDACIÓN Y SANITIZACIÓN DE PARÁMETROS
        const limiteNum = Math.max(1, Math.min(100, parseInt(limite) || 50)); // Máximo 100
        const paginaNum = Math.max(1, parseInt(pagina) || 1);
        const offset = (paginaNum - 1) * limiteNum;

        logger.log('🔢 Parámetros sanitizados:', { limiteNum, paginaNum, offset });

        let query = `SELECT id, nombre, email, rol, isVerified, lastLogin, createdAt, updatedAt FROM users WHERE 1=1`;
        const valores = [];

        if (rol && ['superadmin', 'admin', 'tecnico', 'cliente'].includes(rol)) {
            query += ` AND rol = ?`;
            valores.push(rol);
        }

        // ✅ LIMIT/OFFSET SEGUROS (números validados)
        query += ` ORDER BY createdAt DESC LIMIT ${limiteNum} OFFSET ${offset}`;

        logger.log('📝 Query ejecutada:', query);
        
        const [usuarios] = await pool.execute(query, valores);
        
        logger.log('✅ Usuarios obtenidos correctamente:', usuarios.length);
        return usuarios.map(usuario => new Usuario(usuario));
    } catch (error) {
        console.error('❌ Error en obtenerTodos:', error);
        throw new Error(`Error obteniendo usuarios: ${error.message}`);
    }
}

    // Eliminar usuario
    static async eliminar(id) {
        try {
            const [resultado] = await pool.execute(
                `DELETE FROM users WHERE id = ?`,
                [id]
            );

            return resultado.affectedRows > 0;
        } catch (error) {
            // FK con ON DELETE RESTRICT: el usuario tiene incidencias, mantenimientos o reportes
            if (error.code === 'ER_ROW_IS_REFERENCED_2' || error.errno === 1451) {
                throw new Error('No se puede eliminar el usuario porque tiene incidencias, mantenimientos o reportes asociados');
            }
            throw new Error(`Error al eliminar usuario: ${error.message}`);
        }
    }

    // Obtener estadísticas de usuarios
    static async obtenerEstadisticas() {
        try {
            const [estadisticas] = await pool.execute(`
                SELECT 
                    COUNT(*) as totalUsuarios,
                    COUNT(CASE WHEN isVerified = TRUE THEN 1 END) as usuariosVerificados,
                    COUNT(CASE WHEN rol = 'admin' THEN 1 END) as administradores,
                    COUNT(CASE WHEN rol = 'tecnico' THEN 1 END) as tecnicos,
                    COUNT(CASE WHEN rol = 'cliente' THEN 1 END) as clientes
                FROM users
            `);

            return estadisticas[0];
        } catch (error) {
            throw new Error(`Error al obtener estadísticas: ${error.message}`);
        }
    }

    // Actualizar rol de usuario
    static async actualizarRol(usuarioId, nuevoRol) {
        try {
            const [resultado] = await pool.execute(
                `UPDATE users SET rol = ? WHERE id = ?`,
                [nuevoRol, usuarioId]
            );

            if (resultado.affectedRows === 0) {
                throw new Error('Usuario no encontrado');
            }

            return await this.buscarPorId(usuarioId);
        } catch (error) {
            throw new Error(`Error actualizando rol: ${error.message}`);
        }
    }

  // ✅ Obtener plantas asignadas al usuario desde usuario_plantas
    static async obtenerPlantasAsignadas(usuarioId) {
        try {
            const [plantas] = await pool.execute(
                `SELECT p.*, u.rol AS tipo_usuario 
                 FROM usuario_plantas up 
                 JOIN plants p ON up.planta_id = p.id 
                 JOIN users u ON up.usuario_id = u.id 
                 WHERE up.usuario_id = ?`,
                [usuarioId]
            );
            return plantas;
        } catch (error) {
            throw new Error(`Error al obtener plantas asignadas: ${error.message}`);
        }
    }

    // ✅ Obtener IDs de plantas asignadas al usuario
    static async obtenerPlantaIdsAsignadas(usuarioId) {
        try {
            const [resultados] = await pool.execute(
                `SELECT planta_id FROM usuario_plantas WHERE usuario_id = ?`,
                [usuarioId]
            );
            return resultados.map(row => row.planta_id);
        } catch (error) {
            throw new Error(`Error al obtener IDs de plantas: ${error.message}`);
        }
    }

    // ✅ Asignar planta a usuario
    // El tipo (técnico/cliente) ya no se guarda en usuario_plantas: se deriva de users.rol.
    // Se mantiene el parámetro tipoUsuario solo por compatibilidad con llamadas antiguas.
    static async asignarPlanta(usuarioId, plantaId, tipoUsuario = null) {
        try {
            await pool.execute(
                `INSERT IGNORE INTO usuario_plantas (usuario_id, planta_id) VALUES (?, ?)`,
                [usuarioId, plantaId]
            );

            return true;
        } catch (error) {
            throw new Error(`Error al asignar planta: ${error.message}`);
        }
    }

    // ✅ Remover asignación de planta
    static async removerPlanta(usuarioId, plantaId) {
        try {
            const [resultado] = await pool.execute(
                `DELETE FROM usuario_plantas WHERE usuario_id = ? AND planta_id = ?`,
                [usuarioId, plantaId]
            );
            return resultado.affectedRows > 0;
        } catch (error) {
            throw new Error(`Error al remover planta: ${error.message}`);
        }
    }

    // Quitar todas las asignaciones de plantas de un usuario (p. ej., al cambiar de rol)
    static async removerTodasLasPlantas(usuarioId) {
        try {
            const [resultado] = await pool.execute(
                `DELETE FROM usuario_plantas WHERE usuario_id = ?`,
                [usuarioId]
            );
            return resultado.affectedRows;
        } catch (error) {
            throw new Error(`Error al remover plantas del usuario: ${error.message}`);
        }
    }

    // Usuarios verificados asignados a una planta con alguno de los roles (avisos por correo)
    static async obtenerPorPlantaYRoles(plantaId, roles = []) {
        try {
            if (!roles.length) return [];
            const marcadores = roles.map(() => '?').join(', ');
            const [usuarios] = await pool.execute(
                `SELECT u.id, u.nombre, u.email, u.rol
                 FROM users u
                 INNER JOIN usuario_plantas up ON up.usuario_id = u.id
                 WHERE up.planta_id = ? AND u.isVerified = TRUE AND u.rol IN (${marcadores})`,
                [plantaId, ...roles]
            );
            return usuarios;
        } catch (error) {
            throw new Error(`Error al obtener usuarios de la planta: ${error.message}`);
        }
    }

    // ✅ Verificar si usuario tiene acceso a planta específica
    static async tieneAccesoAPlanta(usuarioId, plantaId) {
        try {
            // Superadmin tiene acceso a todo
            const usuario = await this.buscarPorId(usuarioId);
            if (usuario.rol === 'superadmin') {
                return true;
            }

            // Para otros roles, verificar en usuario_plantas
            const [acceso] = await pool.execute(
                `SELECT id FROM usuario_plantas WHERE usuario_id = ? AND planta_id = ?`,
                [usuarioId, plantaId]
            );

            return acceso.length > 0;
        } catch (error) {
            throw new Error(`Error al verificar acceso: ${error.message}`);
        }
    }

    // ✅ Obtener usuarios por planta
    static async obtenerUsuariosPorPlanta(plantaId) {
        try {
            const [usuarios] = await pool.execute(
                `SELECT u.id, u.nombre, u.email, u.rol, u.rol AS tipo_usuario 
                 FROM usuario_plantas up 
                 JOIN users u ON up.usuario_id = u.id 
                 WHERE up.planta_id = ?`,
                [plantaId]
            );
            return usuarios;
        } catch (error) {
            throw new Error(`Error al obtener usuarios por planta: ${error.message}`);
        }
    }

    // ✅ Obtener usuario completo con plantas asignadas
    static async buscarCompletoPorId(id) {
        try {
            const usuario = await this.buscarPorId(id);
            if (!usuario) {
                return null;
            }

            // Obtener plantas asignadas
            const plantasAsignadas = await this.obtenerPlantasAsignadas(id);
            usuario.plantasAsignadas = plantasAsignadas;

            return usuario;
        } catch (error) {
            throw new Error(`Error al obtener usuario completo: ${error.message}`);
        }
    }
}


