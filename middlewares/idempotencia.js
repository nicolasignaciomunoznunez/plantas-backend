import crypto from "crypto";
import { PeticionIdempotente } from "../models/peticionIdempotenteModel.js";
import { logger } from "../utils/logger.js";

// ==================== IDEMPOTENCY-KEY ====================
// La app móvil guarda en cola los POST hechos sin conexión y los reintenta al
// volver la red. Si la respuesta original se perdió (el servidor sí la
// procesó), el reintento crearía un duplicado. Con la cabecera
// `Idempotency-Key: <uuid>`:
// - Primera vez: se procesa normal. Si responde 2xx, se guarda la respuesta.
// - Reintento con la misma clave y la misma ruta: se devuelve la respuesta
//   guardada (con `Idempotent-Replayed: true`) sin volver a ejecutar nada.
// - Misma clave en otra ruta: 422. Original aún en curso: 409.
// - Si la original respondió 4xx/5xx no se guarda: el cliente puede reintentar.
// Sin la cabecera, todo funciona como siempre. Las claves son por usuario y
// duran 24 horas. Va después de verificarToken (necesita req.usuarioId).

const FORMATO_CLAVE = /^[A-Za-z0-9_\-.:]{8,255}$/;
// Una reserva "en_proceso" más vieja que esto se da por abandonada (caída del proceso)
const SEGUNDOS_ABANDONO = 120;

const limpiarDeVezEnCuando = () => {
    if (crypto.randomInt(100) !== 0) return; // ~1 de cada 100 peticiones con clave
    PeticionIdempotente.limpiarVencidas()
        .catch((error) => console.error("❌ [IDEMPOTENCIA] Error limpiando claves:", error.message));
};

export const idempotencia = () => async (req, res, next) => {
    const clave = req.get("Idempotency-Key");
    if (clave === undefined) return next();

    if (!FORMATO_CLAVE.test(clave)) {
        return res.status(400).json({
            success: false,
            message: "Idempotency-Key inválida: usa entre 8 y 255 caracteres (letras, números, - _ . :)"
        });
    }
    if (!req.usuarioId) return next(); // sin usuario no hay a quién asociar la clave

    const ruta = `${req.method} ${req.originalUrl}`.slice(0, 500);

    let reservaId;
    try {
        limpiarDeVezEnCuando();
        let reserva = await PeticionIdempotente.reservar(req.usuarioId, clave, ruta);

        if (!reserva.nueva && reserva.estado === "en_proceso" && Number(reserva.segundos) > SEGUNDOS_ABANDONO) {
            await PeticionIdempotente.liberar(reserva.id);
            reserva = await PeticionIdempotente.reservar(req.usuarioId, clave, ruta);
        }

        if (!reserva.nueva) {
            if (reserva.ruta !== ruta) {
                return res.status(422).json({
                    success: false,
                    message: "Esta Idempotency-Key ya se usó en otra petición"
                });
            }
            if (reserva.estado === "en_proceso") {
                return res.status(409).json({
                    success: false,
                    message: "La petición original todavía se está procesando. Intenta en unos segundos."
                });
            }
            logger.log(`🔁 [IDEMPOTENCIA] Respuesta repetida para ${ruta}`);
            res.set("Idempotent-Replayed", "true");
            return res.status(reserva.codigo).type("application/json").send(reserva.respuesta);
        }
        reservaId = reserva.id;
    } catch (error) {
        console.error("❌ [IDEMPOTENCIA] Error:", error.message);
        return res.status(500).json({ success: false, message: "Error del servidor al procesar la Idempotency-Key" });
    }

    // Clave reservada: guardar la respuesta cuando el controlador responda
    let terminado = false;
    const jsonOriginal = res.json.bind(res);
    res.json = (cuerpo) => {
        if (terminado) return jsonOriginal(cuerpo);
        terminado = true;
        const codigo = res.statusCode;
        const guardar = codigo >= 200 && codigo < 300
            ? PeticionIdempotente.completar(reservaId, codigo, JSON.stringify(cuerpo))
            : PeticionIdempotente.liberar(reservaId);
        guardar
            .catch((error) => console.error("❌ [IDEMPOTENCIA] Error guardando respuesta:", error.message))
            .finally(() => jsonOriginal(cuerpo));
        return res;
    };

    // Si el cliente corta la conexión, el controlador igual termina y su
    // respuesta se guarda arriba: el reintento la recibe sin duplicar nada.
    // Si el proceso se cae a mitad, la reserva se da por abandonada a los
    // SEGUNDOS_ABANDONO y el reintento se procesa de nuevo.

    next();
};
