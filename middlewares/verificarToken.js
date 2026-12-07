import jwt from "jsonwebtoken";
import { Usuario } from "../models/usuarioModel.js";
import { logger } from "../utils/logger.js";
import { limpiarCookieToken } from "../utils/generarTokenYEstablecerCookie.js";

// ✅ NUEVA VERSIÓN: Middleware que NO bloquea cuando no hay token
export const verificarTokenOpcional = async (req, res, next) => {
  let token;
  
  // Buscar token en headers o cookies
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    token = req.headers.authorization.split(' ')[1];
    logger.log('🔐 [MIDDLEWARE] Token encontrado en Authorization header');
  } else if (req.cookies.token) {
    token = req.cookies.token;
    logger.log('🔐 [MIDDLEWARE] Token encontrado en cookies');
  }
  
  // ✅ CAMBIO CRÍTICO: Si no hay token, CONTINUAR sin error
  if (!token) {
    logger.log('🔐 [MIDDLEWARE] No hay token - continuando sin autenticación');
    req.usuarioId = null;
    req.usuario = null;
    return next();
  }
  
  try {
    const decodificado = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    
    if (!decodificado) {
      logger.log('❌ [MIDDLEWARE] Token inválido - continuando sin autenticación');
      req.usuarioId = null;
      req.usuario = null;
      return next();
    }

    // Verificar que el usuario existe en la base de datos
    const usuario = await Usuario.buscarPorId(decodificado.usuarioId);
    
    if (!usuario) {
      logger.log('❌ [MIDDLEWARE] Usuario no encontrado - continuando sin autenticación');
      req.usuarioId = null;
      req.usuario = null;
      return next();
    }

    // Token emitido antes del último cambio de contraseña: se ignora
    if (usuario.passwordChangedTs && decodificado.iat < usuario.passwordChangedTs) {
      req.usuarioId = null;
      req.usuario = null;
      return next();
    }

    // Usuario no verificado: se trata como no autenticado
    if (!usuario.isVerified) {
      logger.log('⚠️ [MIDDLEWARE] Usuario no verificado - continuando sin autenticación');
      req.usuarioId = null;
      req.usuario = null;
      return next();
    }

    req.usuarioId = decodificado.usuarioId;
    req.usuario = usuario;
    logger.log('✅ [MIDDLEWARE] Usuario autenticado:', usuario.email);
    next();
  } catch (error) {
    logger.log("❌ [MIDDLEWARE] Error verificando token:", error.message);
    
    // ✅ LIMPIAR cookie si el token es inválido
    limpiarCookieToken(res);
    
    req.usuarioId = null;
    req.usuario = null;
    next();
  }
};

// ✅ CORREGIR NOMBRE: Cambiar "verificarTokenRequerido" por "verificarToken"
export const verificarToken = async (req, res, next) => {
  let token;
  
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    token = req.headers.authorization.split(' ')[1];
    logger.log('🔐 [MIDDLEWARE REQUERIDO] Token encontrado en headers');
  } else if (req.cookies.token) {
    token = req.cookies.token;
    logger.log('🔐 [MIDDLEWARE REQUERIDO] Token encontrado en cookies');
  }
  
  if (!token) {
    logger.log('❌ [MIDDLEWARE REQUERIDO] No hay token - ERROR 401');
    return res.status(401).json({ 
      success: false, 
      message: "No estás autorizado para ver este contenido" 
    });
  }
  
  try {
    const decodificado = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    const usuario = await Usuario.buscarPorId(decodificado.usuarioId);
    
    if (!usuario) {
      logger.log('❌ [MIDDLEWARE REQUERIDO] Usuario no encontrado - ERROR 401');
      return res.status(401).json({ 
        success: false, 
        message: "Usuario no encontrado" 
      });
    }

    // JWT emitido antes del último cambio/restablecimiento de contraseña: ya no vale
    if (usuario.passwordChangedTs && decodificado.iat < usuario.passwordChangedTs) {
      limpiarCookieToken(res);
      return res.status(401).json({ success: false, message: "Sesión expirada, inicia sesión nuevamente" });
    }

    // El registro entrega un token, pero no da acceso hasta verificar el email
    if (!usuario.isVerified) {
      return res.status(403).json({
        success: false,
        code: "EMAIL_NO_VERIFICADO",
        message: "Debes verificar tu email antes de continuar"
      });
    }

    req.usuarioId = decodificado.usuarioId;
    req.usuario = usuario;
    logger.log('✅ [MIDDLEWARE REQUERIDO] Usuario autenticado:', usuario.email);
    next();
  } catch (error) {
    logger.log("❌ [MIDDLEWARE REQUERIDO] Error:", error.message);
    limpiarCookieToken(res);
    
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: "Token expirado" });
    }
    
    return res.status(401).json({ success: false, message: "Token inválido" });
  }
};

// Middleware para verificar rol específico
export const verificarRol = (rolesPermitidos = []) => {
  return async (req, res, next) => {
    try {
      const usuario = await Usuario.buscarPorId(req.usuarioId);
      
      if (!usuario) {
        return res.status(404).json({
          success: false,
          message: "Usuario no encontrado."
        });
      }

      // ✅ SUPERADMIN tiene acceso total sin importar rolesPermitidos
      if (usuario.rol === 'superadmin') {
        logger.log('✅ [SUPERADMIN] Acceso total concedido');
        return next();
      }

      // ✅ Para otros roles, verificar si están en los permitidos
      if (!rolesPermitidos.includes(usuario.rol)) {
        return res.status(403).json({
          success: false,
          message: "No tienes permisos para realizar esta acción."
        });
      }

      logger.log(`✅ [${usuario.rol}] Acceso concedido para roles:`, rolesPermitidos);
      next();
    } catch (error) {
      logger.log("Error en verificación de rol:", error);
      res.status(500).json({
        success: false,
        message: "Error del servidor en verificación de permisos."
      });
    }
  };
};

// ✅ CORREGIR: Actualizar la referencia aquí también
export const autenticarYAutorizar = (rolesPermitidos = []) => {
  return [
    verificarToken, // ✅ Ahora esta función existe
    verificarRol(rolesPermitidos)
  ];
};