import jwt from "jsonwebtoken";

// Opciones de la cookie "token". Si el frontend vive en otro dominio (p. ej.
// Vercel + Render), el navegador solo la envía con SameSite=None y Secure:
// COOKIE_SAMESITE=none. Por defecto "strict" (frontend y API en el mismo sitio).
const opcionesCookieBase = () => {
    const valor = (process.env.COOKIE_SAMESITE || "strict").toLowerCase();
    const sameSite = ["strict", "lax", "none"].includes(valor) ? valor : "strict";
    return {
        httpOnly: true,
        // SameSite=None exige Secure (los navegadores rechazan la cookie si no)
        secure: process.env.NODE_ENV === "production" || sameSite === "none",
        sameSite,
    };
};

export const generarTokenYEstablecerCookie = (res, usuarioId) => {
    // Generar token JWT
    const token = jwt.sign(
        { usuarioId },  // Cambiado de userId a usuarioId
        process.env.JWT_SECRET, 
        { expiresIn: process.env.JWT_EXPIRES_IN || "15d" }
    );

    // Establecer cookie HTTP-only
    res.cookie("token", token, {
        ...opcionesCookieBase(),
        maxAge: 15 * 24 * 60 * 60 * 1000, // 15 días
    });

    return token; // ✅ Devolver el token para que el frontend lo use
};

// Versión alternativa con más opciones de configuración
export const generarToken = (usuarioId) => {
    return jwt.sign(
        { usuarioId },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_EXPIRES_IN || "15d" }
    );
};

export const establecerCookie = (res, token, opciones = {}) => {
    const opcionesPorDefecto = {
        ...opcionesCookieBase(),
        maxAge: 15 * 24 * 60 * 60 * 1000, // 15 días
    };

    res.cookie("token", token, { ...opcionesPorDefecto, ...opciones });
};

// Función para generar token y establecer cookie por separado
export const generarTokenYEstablecerCookieModular = (res, usuarioId) => {
    const token = generarToken(usuarioId);
    establecerCookie(res, token);
    return token;
};

// Función para limpiar cookie (logout)
export const limpiarCookieToken = (res) => {
    // Mismas opciones que al crearla: si no, el navegador ignora el borrado
    res.clearCookie("token", opcionesCookieBase());
};