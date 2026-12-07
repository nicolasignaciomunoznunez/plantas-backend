import bcryptjs from "bcryptjs";
import crypto from "crypto";
import { generarTokenYEstablecerCookie, limpiarCookieToken } from "../utils/generarTokenYEstablecerCookie.js";
import  EmailService  from "../services/BrevoService.js";
import { Usuario } from "../models/usuarioModel.js";
import { logger } from "../utils/logger.js";
import jwt from "jsonwebtoken";
import {
  OTP_MINUTOS_EXPIRACION,
  OTP_MAX_INTENTOS,
  OTP_SEGUNDOS_ENTRE_REENVIOS,
  generarCodigoOTP,
  generarTokenRestablecimiento,
  hashearToken,
  coincideConHash
} from "../utils/otp.js";

const LONGITUD_MINIMA_PASSWORD = 8;
const MINUTOS_EXPIRACION_RESET = 60;
const MENSAJE_CODIGO_INVALIDO = "Código inválido o expirado. Solicita uno nuevo si es necesario.";
// Hash bcrypt de relleno: se compara cuando el email no existe para que el login
// tarde lo mismo exista o no el usuario (evita enumeración por tiempo de respuesta).
const HASH_RELLENO = bcryptjs.hashSync(crypto.randomBytes(16).toString("hex"), 10);

// Identifica al usuario que verifica: por email del body o, si no viene,
// por el JWT que se entrega al registrarse (cookie o header Authorization).
const buscarUsuarioParaVerificacion = async (req) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim() : "";
  if (email) return Usuario.buscarPorEmail(email);

  let token = null;
  if (req.headers.authorization?.startsWith("Bearer ")) {
    token = req.headers.authorization.split(" ")[1];
  } else if (req.cookies?.token) {
    token = req.cookies.token;
  }
  if (!token) return null;
  try {
    const decodificado = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    return Usuario.buscarPorId(decodificado.usuarioId);
  } catch {
    return null;
  }
};

export const registrar = async (req, res) => {
  // El rol NUNCA se toma del body: todo registro público es 'cliente'.
  // Los roles se cambian solo vía PUT /auth/usuarios/:usuarioId/rol (superadmin).
  const { email, password, nombre } = req.body;

  try {
    if (!email || !password || !nombre) {
      return res.status(400).json({ success: false, message: "Complete todos los campos" });
    }

    // Validar formato de email
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ success: false, message: "Formato de email inválido" });
    }

    // Validar longitud de contraseña
    if (typeof password !== "string" || password.length < LONGITUD_MINIMA_PASSWORD) {
      return res.status(400).json({ success: false, message: `La contraseña debe tener al menos ${LONGITUD_MINIMA_PASSWORD} caracteres` });
    }

    const usuarioYaExiste = await Usuario.buscarPorEmail(email);

    if (usuarioYaExiste) {
      // Cuenta sin verificar (p. ej. el email del código no llegó): no se toca la
      // contraseña; el frontend ofrece pedir un código nuevo con /reenviar-codigo.
      if (!usuarioYaExiste.isVerified) {
        return res.status(400).json({
          success: false,
          code: "EMAIL_NO_VERIFICADO",
          message: "Ya existe una cuenta pendiente de verificación con este email. Solicita un nuevo código."
        });
      }
      return res.status(400).json({ success: false, message: "El usuario ya existe" });
    }

    const contraseñaHasheada = await bcryptjs.hash(password, 10);
    
    // Código de verificación de 6 dígitos (criptográfico). En BD solo se guarda su hash.
    const codigoVerificacion = generarCodigoOTP();

    const nuevoUsuario = await Usuario.crear({
      email,
      password_hash: contraseñaHasheada,
      nombre,
      rol: 'cliente',
      verificationTokenHash: hashearToken(codigoVerificacion),
      minutosExpiracion: OTP_MINUTOS_EXPIRACION,
    });

    // El token no da acceso a rutas protegidas hasta verificar el email (ver verificarToken)
    const token = generarTokenYEstablecerCookie(res, nuevoUsuario.id);

    // Enviar email de verificación
    const emailResult = await EmailService.sendVerificationEmail(
      nuevoUsuario.email, 
      codigoVerificacion, 
      nuevoUsuario.nombre
    );

    if (!emailResult.success) {
      console.warn('⚠️ Usuario creado pero email no enviado:', emailResult.error);
      // El código nunca llegó: se anula para que /reenviar-codigo funcione de inmediato
      await Usuario.anularTokenVerificacion(nuevoUsuario.id);
    }

    res.status(201).json({
      success: true,
      message: "Usuario creado correctamente" + (emailResult.success ? "" : " (pero email no enviado)"),
      emailEnviado: Boolean(emailResult.success),
      usuario: {
        id: nuevoUsuario.id,
        email: nuevoUsuario.email,
        nombre: nuevoUsuario.nombre,
        rol: nuevoUsuario.rol,
        estaVerificado: false, // Siempre false al registrar
        creadoEn: nuevoUsuario.creadoEn || nuevoUsuario.createdAt,
        actualizadoEn: nuevoUsuario.actualizadoEn || nuevoUsuario.updatedAt
      },
      token: token,
    });
  } catch (error) {
    logger.log("Error en registro:", error);
    if (error.message.includes('ER_DUP_ENTRY') || error.message.includes('El email ya está registrado')) {
      return res.status(400).json({ success: false, message: "El usuario ya existe" });
    }
    res.status(500).json({ success: false, message: "Error del servidor" });
  }
};

// Body: { email, code }. Si no viene email, se usa el JWT entregado al registrarse.
export const verificarEmail = async (req, res) => {
  const code = typeof req.body?.code === "string" || typeof req.body?.code === "number"
    ? String(req.body.code).trim()
    : "";

  try {
    if (!code) {
      return res.status(400).json({ 
        success: false, 
        message: "Código de verificación es requerido" 
      });
    }

    if (!/^\d{6}$/.test(code)) {
      return res.status(400).json({ success: false, message: MENSAJE_CODIGO_INVALIDO });
    }

    const usuario = await buscarUsuarioParaVerificacion(req);

    // Mismo mensaje en todos los casos de fallo para no revelar si el email existe
    if (!usuario || usuario.isVerified) {
      return res.status(400).json({ success: false, message: MENSAJE_CODIGO_INVALIDO });
    }

    // Se consume el intento ANTES de comparar (atómico): tras OTP_MAX_INTENTOS fallos
    // el código queda inutilizable aunque se acierte después.
    const quedanIntentos = await Usuario.consumirIntentoVerificacion(usuario.id, OTP_MAX_INTENTOS);
    if (!quedanIntentos) {
      return res.status(400).json({ success: false, message: MENSAJE_CODIGO_INVALIDO });
    }

    if (!coincideConHash(code, usuario.verificationToken)) {
      return res.status(400).json({ success: false, message: MENSAJE_CODIGO_INVALIDO });
    }

    const usuarioActualizado = await Usuario.verificarUsuario(usuario.id);

    // Enviar email de bienvenida
    await EmailService.sendWelcomeEmail(usuarioActualizado.email, usuarioActualizado.nombre);

    res.status(200).json({
      success: true,
      message: "Email verificado correctamente",
      usuario: {
        id: usuarioActualizado.id,
        email: usuarioActualizado.email,
        nombre: usuarioActualizado.nombre,
        rol: usuarioActualizado.rol,
        estaVerificado: true,
        creadoEn: usuarioActualizado.createdAt,
        actualizadoEn: usuarioActualizado.updatedAt
      }
    });
  } catch (error) {
    logger.log("Error en la verificación del email:", error);
    res.status(500).json({ success: false, message: "Error del servidor" });
  }
};

// Body: { email } (o el JWT del registro). Siempre responde lo mismo para no revelar
// si el email existe o ya está verificado.
export const reenviarCodigoVerificacion = async (req, res) => {
  const respuestaGenerica = {
    success: true,
    message: "Si la cuenta existe y no está verificada, enviamos un nuevo código a su email."
  };

  try {
    const usuario = await buscarUsuarioParaVerificacion(req);
    if (!usuario || usuario.isVerified) {
      return res.status(200).json(respuestaGenerica);
    }

    const codigo = generarCodigoOTP();
    const renovado = await Usuario.renovarTokenVerificacion(
      usuario.id,
      hashearToken(codigo),
      OTP_MINUTOS_EXPIRACION,
      OTP_SEGUNDOS_ENTRE_REENVIOS
    );

    // Si se pidió hace menos de OTP_SEGUNDOS_ENTRE_REENVIOS, no se reenvía
    if (renovado) {
      const emailResult = await EmailService.sendVerificationEmail(usuario.email, codigo, usuario.nombre);
      if (!emailResult.success) {
        console.warn('⚠️ No se pudo reenviar el código de verificación:', emailResult.error);
        // El envío fallido no cuenta para el tiempo mínimo entre reenvíos: se puede reintentar ya
        await Usuario.anularTokenVerificacion(usuario.id);
      }
    }

    res.status(200).json(respuestaGenerica);
  } catch (error) {
    logger.log("Error en reenviarCodigoVerificacion:", error);
    res.status(500).json({ success: false, message: "Error del servidor" });
  }
};

export const iniciarSesion = async (req, res) => {
  const { email, password } = req.body;
  
  try {
    // Validaciones básicas
    if (!email || !password) {
      return res.status(400).json({ 
        success: false, 
        message: "Email y contraseña son requeridos" 
      });
    }

    // Buscar usuario. Se compara la contraseña siempre (con un hash de relleno si
    // no existe) para que la respuesta no revele qué emails están registrados.
    const usuario = await Usuario.buscarPorEmail(email);
    const esContraseñaValida = await bcryptjs.compare(
      String(password),
      usuario ? usuario.password_hash : HASH_RELLENO
    );
    if (!usuario || !esContraseñaValida) {
      return res.status(400).json({ 
        success: false, 
        message: "Credenciales inválidas" 
      });
    }

    // Solo quien conoce la contraseña llega a saber que falta verificar el email
    const estaVerificado = usuario.estaVerificado || usuario.isVerified;
    if (!estaVerificado) {
      return res.status(403).json({ 
        success: false, 
        code: "EMAIL_NO_VERIFICADO",
        message: "Por favor verifica tu email antes de iniciar sesión" 
      });
    }

    // Generar token y actualizar último inicio de sesión
    const token = generarTokenYEstablecerCookie(res, usuario.id);
    await Usuario.actualizarUltimoInicioSesion(usuario.id);
    
    // Obtener usuario actualizado
    const usuarioActualizado = await Usuario.buscarPorId(usuario.id);

    // Respuesta consistente
    res.status(200).json({
      success: true,
      message: "Conectado correctamente",
      usuario: {
        id: usuarioActualizado.id,
        email: usuarioActualizado.email,
        nombre: usuarioActualizado.nombre,
        rol: usuarioActualizado.rol,
        estaVerificado: true,
        ultimoInicioSesion: usuarioActualizado.ultimoInicioSesion || usuarioActualizado.lastLogin,
        creadoEn: usuarioActualizado.creadoEn || usuarioActualizado.createdAt,
        actualizadoEn: usuarioActualizado.actualizadoEn || usuarioActualizado.updatedAt
      },
      token: token,
    });
  } catch (error) {
    logger.log("Error al iniciar sesión:", error);
    res.status(400).json({ 
      success: false, 
      message: "Error del servidor" 
    });
  }
};

export const cerrarSesion = async (req, res) => {
  limpiarCookieToken(res);
  res.status(200).json({ 
    success: true, 
    message: "Sesión cerrada correctamente" 
  });
};

export const olvideContraseña = async (req, res) => {
  const { email } = req.body;
  const respuestaGenerica = { 
    success: true, 
    message: "Si el email existe, se enviarán instrucciones para restablecer la contraseña" 
  };
  
  try {
    if (!email) {
      return res.status(400).json({ 
        success: false, 
        message: "El email es requerido" 
      });
    }

    const usuario = await Usuario.buscarPorEmail(email);

    if (!usuario) {
      // Por seguridad, no revelar si el email existe
      return res.status(200).json(respuestaGenerica);
    }

    // El token en claro solo viaja en el link del email; en BD se guarda su hash
    const tokenRestablecimiento = generarTokenRestablecimiento();
    await Usuario.establecerTokenRestablecimiento(
      usuario.id,
      hashearToken(tokenRestablecimiento),
      MINUTOS_EXPIRACION_RESET
    );

    const emailResult = await EmailService.sendPasswordResetEmail(usuario.email, tokenRestablecimiento, usuario.nombre);
    if (emailResult && !emailResult.success) {
      console.warn('⚠️ No se pudo enviar el email de restablecimiento:', emailResult.error);
    }

    res.status(200).json(respuestaGenerica);
  } catch (error) {
    logger.log("Error en olvideContraseña:", error);
    res.status(500).json({ 
      success: false, 
      message: "Error del servidor" 
    });
  }
};

export const restablecerContraseña = async (req, res) => {
  try {
    const { token } = req.params;
    const { password } = req.body;

    if (typeof password !== "string" || password.length < LONGITUD_MINIMA_PASSWORD) {
      return res.status(400).json({ 
        success: false, 
        message: `La contraseña debe tener al menos ${LONGITUD_MINIMA_PASSWORD} caracteres` 
      });
    }

    if (!token || !/^[a-f0-9]{40,128}$/i.test(token)) {
      return res.status(400).json({ success: false, message: "Token inválido o expirado" });
    }

    const usuario = await Usuario.buscarPorTokenRestablecimiento(hashearToken(token));

    if (!usuario) {
      return res.status(400).json({ 
        success: false, 
        message: "Token inválido o expirado" 
      });
    }

    // actualizarContraseña borra el resetToken (un solo uso) e invalida los JWT anteriores
    const contraseñaHasheada = await bcryptjs.hash(password, 10);
    await Usuario.actualizarContraseña(usuario.id, contraseñaHasheada);

    // El link llegó a su email: eso prueba que es suyo. Si la cuenta seguía sin
    // verificar (p. ej. nunca recibió el código), queda verificada y puede entrar.
    if (!usuario.isVerified) {
      await Usuario.verificarUsuario(usuario.id);
    }

    // Enviar confirmación
    await EmailService.sendPasswordResetConfirmation(usuario.email, usuario.nombre);

    res.status(200).json({ 
      success: true, 
      message: "Contraseña restablecida exitosamente" 
    });
  } catch (error) {
    logger.log("Error en restablecerContraseña:", error);
    res.status(500).json({ 
      success: false, 
      message: "Error del servidor" 
    });
  }
};

export const verificarAutenticacion = async (req, res) => {
  try {
    logger.log('🔐 [AUTH CONTROLLER] Verificando autenticación - usuarioId:', req.usuarioId);
    
    if (!req.usuarioId) {
      logger.log('❌ [AUTH CONTROLLER] Usuario NO autenticado');
      return res.status(200).json({ 
        success: false, 
        message: "No autenticado",
        usuario: null 
      });
    }

    // ✅ CRÍTICO: Obtener el usuario ACTUALIZADO de la base de datos
    const usuarioActual = await Usuario.buscarPorId(req.usuarioId);
    
    if (!usuarioActual) {
      logger.log('❌ [AUTH CONTROLLER] Usuario no encontrado en BD');
      return res.status(200).json({ 
        success: false, 
        message: "Usuario no encontrado",
        usuario: null 
      });
    }

    logger.log('🔐 [AUTH CONTROLLER] Usuario de BD:', {
      id: usuarioActual.id,
      email: usuarioActual.email,
      rol: usuarioActual.rol // ← Este es el rol REAL de la base de datos
    });

    const usuarioSinContraseña = {
      id: usuarioActual.id,
      email: usuarioActual.email,
      nombre: usuarioActual.nombre,
      rol: usuarioActual.rol, // ← Usar el rol de la BD, no del req.usuario
      estaVerificado: usuarioActual.estaVerificado || usuarioActual.isVerified || false,
      ultimoInicioSesion: usuarioActual.ultimoInicioSesion || usuarioActual.lastLogin,
      creadoEn: usuarioActual.creadoEn || usuarioActual.createdAt,
      actualizadoEn: usuarioActual.actualizadoEn || usuarioActual.updatedAt
    };

    logger.log('✅ [AUTH CONTROLLER] Usuario autenticado:', usuarioSinContraseña.email, 'Rol:', usuarioSinContraseña.rol);
    res.status(200).json({ 
      success: true, 
      usuario: usuarioSinContraseña 
    });
  } catch (error) {
    logger.log("Error en verificarAutenticacion:", error);
    res.status(200).json({ 
      success: false, 
      message: "Error de autenticación",
      usuario: null
    });
  }
};

export const obtenerPerfil = async (req, res) => {
  try {
    logger.log('🔄 [AUTH CONTROLLER] Obteniendo perfil usuario:', req.usuarioId);
    
    const usuario = await Usuario.buscarPorId(req.usuarioId);
    
    if (!usuario) {
      return res.status(404).json({ 
        success: false, 
        message: "Usuario no encontrado" 
      });
    }

    res.status(200).json({
      success: true,
      usuario: {
        id: usuario.id,
        email: usuario.email,
        nombre: usuario.nombre,
        rol: usuario.rol,
        estaVerificado: usuario.estaVerificado || usuario.isVerified || false,
        ultimoInicioSesion: usuario.ultimoInicioSesion || usuario.lastLogin,
        creadoEn: usuario.creadoEn || usuario.createdAt,
        actualizadoEn: usuario.actualizadoEn || usuario.updatedAt
      }
    });
  } catch (error) {
    logger.log("❌ [AUTH CONTROLLER] Error en obtenerPerfil:", error);
    res.status(500).json({ 
      success: false, 
      message: "Error del servidor" 
    });
  }
};

export const obtenerTodosLosUsuarios = async (req, res) => {
  try {
    const { limite = 10, pagina = 1 } = req.query;
    const usuarios = await Usuario.obtenerTodos(parseInt(limite), parseInt(pagina));

    res.status(200).json({
      success: true,
      usuarios,
      paginacion: {
        limite: parseInt(limite),
        pagina: parseInt(pagina)
      }
    });
  } catch (error) {
    logger.log("Error al obtener usuarios:", error);
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

export const actualizarPerfil = async (req, res) => {
  try {
    const { nombre, email } = req.body;
    logger.log('🔄 [AUTH CONTROLLER] Actualizando perfil usuario:', req.usuarioId);
    
    if (!nombre || !email) {
      return res.status(400).json({ 
        success: false, 
        message: "Nombre y email son requeridos" 
      });
    }

    const usuarioActualizado = await Usuario.actualizarPerfil(req.usuarioId, {
      nombre,
      email
    });

    res.status(200).json({
      success: true,
      message: "Perfil actualizado correctamente",
      usuario: {
        id: usuarioActualizado.id,
        email: usuarioActualizado.email,
        nombre: usuarioActualizado.nombre,
        rol: usuarioActualizado.rol,
        estaVerificado: usuarioActualizado.estaVerificado || usuarioActualizado.isVerified || false,
        ultimoInicioSesion: usuarioActualizado.ultimoInicioSesion || usuarioActualizado.lastLogin,
        creadoEn: usuarioActualizado.creadoEn || usuarioActualizado.createdAt,
        actualizadoEn: usuarioActualizado.actualizadoEn || usuarioActualizado.updatedAt
      }
    });
  } catch (error) {
    logger.log("❌ [AUTH CONTROLLER] Error en actualizarPerfil:", error);
    res.status(500).json({ 
      success: false, 
      message: error.message 
    });
  }
};

export const cambiarContraseña = async (req, res) => {
  try {
    const { contraseñaActual, nuevaContraseña } = req.body;
    logger.log('🔄 [AUTH CONTROLLER] Cambiando contraseña usuario:', req.usuarioId);
    
    if (!contraseñaActual || !nuevaContraseña) {
      logger.log('❌ [AUTH CONTROLLER] Campos faltantes');
      return res.status(400).json({ 
        success: false, 
        message: "Todos los campos son requeridos" 
      });
    }

    if (typeof nuevaContraseña !== "string" || nuevaContraseña.length < LONGITUD_MINIMA_PASSWORD) {
      return res.status(400).json({ 
        success: false, 
        message: `La nueva contraseña debe tener al menos ${LONGITUD_MINIMA_PASSWORD} caracteres` 
      });
    }

    const usuario = await Usuario.buscarPorId(req.usuarioId);
    
    if (!usuario) {
      logger.log('❌ [AUTH CONTROLLER] Usuario no encontrado');
      return res.status(404).json({ 
        success: false, 
        message: "Usuario no encontrado" 
      });
    }

    logger.log('🔑 [AUTH CONTROLLER] Verificando contraseña actual...');
    const esContraseñaValida = await bcryptjs.compare(contraseñaActual, usuario.password_hash);
    
    if (!esContraseñaValida) {
      logger.log('❌ [AUTH CONTROLLER] Contraseña actual incorrecta');
      return res.status(400).json({ 
        success: false, 
        message: "La contraseña actual es incorrecta" 
      });
    }

    logger.log('🔑 [AUTH CONTROLLER] Hasheando nueva contraseña...');
    const nuevaContraseñaHasheada = await bcryptjs.hash(nuevaContraseña, 10);
    await Usuario.actualizarContraseña(req.usuarioId, nuevaContraseñaHasheada);

    // Cambiar la contraseña invalida los JWT anteriores (incluido el actual):
    // se emite uno nuevo para no cerrar la sesión de quien hizo el cambio.
    const token = generarTokenYEstablecerCookie(res, req.usuarioId);

    logger.log('✅ [AUTH CONTROLLER] Contraseña cambiada exitosamente');
    res.status(200).json({
      success: true,
      message: "Contraseña actualizada correctamente",
      token
    });
  } catch (error) {
    logger.log("❌ [AUTH CONTROLLER] Error en cambiarContraseña:", error);
    res.status(500).json({ 
      success: false, 
      message: error.message 
    });
  }


};

// ✅ Obtener todos los usuarios (solo superadmin/admin)
export const obtenerUsuarios = async (req, res) => {
  try {
    logger.log('👥 [AUTH CONTROLLER] Obteniendo lista de usuarios');

    // Verificar permisos
    if (!['superadmin', 'admin'].includes(req.usuario.rol)) {
      return res.status(403).json({
        success: false,
        message: "No tienes permisos para ver todos los usuarios"
      });
    }

    const { limite = 50, pagina = 1, rol } = req.query;
    
    // ✅ SANITIZACIÓN COMPLETA DE PARÁMETROS
    const limiteNum = Math.max(1, Math.min(100, parseInt(limite) || 50));
    const paginaNum = Math.max(1, parseInt(pagina) || 1);
    const rolesVisibles = req.usuario.rol === 'superadmin'
      ? ['superadmin', 'admin', 'tecnico', 'cliente']
      : ['tecnico', 'cliente']; // admin gestiona técnicos y clientes, no otros admins
    if (rol && !rolesVisibles.includes(rol)) {
      return res.status(403).json({
        success: false,
        message: "No tienes permisos para ver usuarios con ese rol"
      });
    }
    const rolProcesado = (rol && rol !== '') ? rol : null;

    logger.log('📊 [AUTH CONTROLLER] Parámetros sanitizados:', {
      limite: limiteNum,
      pagina: paginaNum, 
      rol: rolProcesado
    });

    // ✅ LLAMADA SEGURA AL MODELO
    const usuarios = (await Usuario.obtenerTodos(limiteNum, paginaNum, rolProcesado))
      .filter(u => rolesVisibles.includes(u.rol));

    res.status(200).json({
      success: true,
      usuarios: usuarios.map(usuario => ({
        id: usuario.id,
        nombre: usuario.nombre,
        email: usuario.email,
        rol: usuario.rol,
        estaVerificado: usuario.estaVerificado || usuario.isVerified || false,
        ultimoInicioSesion: usuario.ultimoInicioSesion || usuario.lastLogin,
        createdAt: usuario.creadoEn || usuario.createdAt
      })),
      paginacion: {
        limite: limiteNum,
        pagina: paginaNum
      }
    });
  } catch (error) {
    logger.log("❌ [AUTH CONTROLLER] Error obteniendo usuarios:", error);
    res.status(500).json({
      success: false,
      message: "Error del servidor al obtener usuarios"
    });
  }
};

// ✅ Actualizar rol de usuario (solo superadmin)
export const actualizarRolUsuario = async (req, res) => {
  try {
    const { usuarioId } = req.params;
    const { nuevoRol } = req.body;

    logger.log('🔄 [AUTH CONTROLLER] Actualizando rol usuario:', { usuarioId, nuevoRol });

    // Solo superadmin puede cambiar roles
    if (req.usuario.rol !== 'superadmin') {
      return res.status(403).json({
        success: false,
        message: "Solo el superadmin puede cambiar roles de usuarios"
      });
    }

    // Validar rol
    const rolesPermitidos = ['admin', 'tecnico', 'cliente'];
    if (!rolesPermitidos.includes(nuevoRol)) {
      return res.status(400).json({
        success: false,
        message: "Rol no válido"
      });
    }

    // No permitir cambiar el rol del propio superadmin
    if (parseInt(usuarioId) === req.usuario.id) {
      return res.status(400).json({
        success: false,
        message: "No puedes cambiar tu propio rol"
      });
    }

    const usuarioActual = await Usuario.buscarPorId(usuarioId);
    if (!usuarioActual) {
      return res.status(404).json({
        success: false,
        message: "Usuario no encontrado"
      });
    }

    const usuarioActualizado = await Usuario.actualizarRol(usuarioId, nuevoRol);

    // Las plantas de un cliente y las de un técnico/admin significan cosas distintas:
    // al pasar de cliente a personal (o al revés) se quitan sus asignaciones.
    const eraCliente = usuarioActual.rol === 'cliente';
    const esCliente = nuevoRol === 'cliente';
    let asignacionesEliminadas = false;
    if (eraCliente !== esCliente) {
      await Usuario.removerTodasLasPlantas(usuarioId);
      asignacionesEliminadas = true;
    }

    res.status(200).json({
      success: true,
      message: asignacionesEliminadas
        ? "Rol actualizado correctamente. Se quitaron sus plantas asignadas; asígnalas de nuevo si corresponde"
        : "Rol actualizado correctamente",
      usuario: {
        id: usuarioActualizado.id,
        nombre: usuarioActualizado.nombre,
        email: usuarioActualizado.email,
        rol: usuarioActualizado.rol
      }
    });
  } catch (error) {
    logger.log("❌ [AUTH CONTROLLER] Error actualizando rol:", error);
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};