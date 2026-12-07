import jwt from "jsonwebtoken";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";

// ==================== RATE LIMIT GLOBAL DE /api ====================
// Las redes móviles comparten una misma IP entre muchos teléfonos (CGNAT), así
// que un límite solo por IP bloquearía a técnicos y clientes que no hicieron
// nada. Por eso:
// - Petición con un JWT válido (Bearer o cookie): se cuenta por usuario.
// - Sin token, o con uno inválido: se cuenta por IP, con el límite de siempre.
// Aquí solo se verifica la firma del JWT (barato, sin BD) para elegir la clave;
// la autenticación real (usuario existe, verificado, contraseña cambiada) la
// sigue haciendo verificarToken en cada ruta.

const VENTANA_MS = 15 * 60 * 1000; // 15 minutos
const esProduccion = process.env.NODE_ENV === "production";

const entero = (valor, porDefecto) => {
    const n = Number.parseInt(valor, 10);
    return Number.isInteger(n) && n > 0 ? n : porDefecto;
};

// Se pueden ajustar sin tocar código (RATE_LIMIT_USUARIO_MAX, RATE_LIMIT_IP_MAX)
const MAX_POR_USUARIO = entero(process.env.RATE_LIMIT_USUARIO_MAX, esProduccion ? 300 : 3000);
const MAX_POR_IP = entero(process.env.RATE_LIMIT_IP_MAX, esProduccion ? 100 : 1000);

// usuarioId del JWT si la firma es válida y no expiró; null en otro caso
const usuarioDelToken = (req) => {
    if (req._limiteUsuarioId !== undefined) return req._limiteUsuarioId;

    let token = null;
    const cabecera = req.headers.authorization;
    if (cabecera && cabecera.startsWith("Bearer ")) {
        token = cabecera.slice(7);
    } else if (req.cookies?.token) {
        token = req.cookies.token;
    }

    let usuarioId = null;
    if (token) {
        try {
            const decodificado = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
            if (decodificado?.usuarioId) usuarioId = decodificado.usuarioId;
        } catch {
            usuarioId = null;
        }
    }
    req._limiteUsuarioId = usuarioId;
    return usuarioId;
};

export const limitadorApi = rateLimit({
    windowMs: VENTANA_MS,
    limit: (req) => (usuarioDelToken(req) ? MAX_POR_USUARIO : MAX_POR_IP),
    keyGenerator: (req) => {
        const usuarioId = usuarioDelToken(req);
        return usuarioId ? `usuario:${usuarioId}` : `ip:${ipKeyGenerator(req.ip)}`;
    },
    handler: (req, res, next, opciones) => {
        const mensaje = usuarioDelToken(req)
            ? "Demasiadas solicitudes desde tu cuenta. Espera unos minutos antes de intentarlo nuevamente."
            : "Demasiadas solicitudes desde esta IP, por favor intente después de 15 minutos";
        res.status(opciones.statusCode).json({ success: false, message: mensaje });
    },
    standardHeaders: true,
    legacyHeaders: false
});
