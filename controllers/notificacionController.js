import { DispositivoPush } from "../models/dispositivoPushModel.js";
import { esTokenExpo } from "../services/expoPush.js";
import { logger } from "../utils/logger.js";

const PLATAFORMAS = ["ios", "android"];

// La app móvil registra el token de Expo Push del teléfono al iniciar sesión
// (y cada vez que abre, por si cambió). Repetirlo no crea duplicados.
export const registrarDispositivo = async (req, res) => {
    try {
        const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
        const plataforma = req.body?.plataforma ?? null;

        if (!esTokenExpo(token)) {
            return res.status(400).json({ success: false, message: "Token de notificaciones inválido" });
        }
        if (plataforma !== null && !PLATAFORMAS.includes(plataforma)) {
            return res.status(400).json({ success: false, message: "La plataforma debe ser 'ios' o 'android'" });
        }

        await DispositivoPush.registrar(req.usuarioId, token, plataforma);
        logger.log(`📱 [PUSH] Dispositivo registrado para usuario ${req.usuarioId}`);
        res.status(201).json({ success: true, message: "Dispositivo registrado" });
    } catch (error) {
        console.error("❌ Error registrando dispositivo:", error.message);
        res.status(500).json({ success: false, message: error.message });
    }
};

// Al cerrar sesión la app borra su token: ese teléfono deja de recibir avisos.
// Solo se puede borrar un token propio.
export const eliminarDispositivo = async (req, res) => {
    try {
        const { token } = req.params;
        const eliminado = await DispositivoPush.eliminar(req.usuarioId, token);
        if (!eliminado) {
            return res.status(404).json({ success: false, message: "Dispositivo no encontrado" });
        }
        res.json({ success: true, message: "Dispositivo eliminado" });
    } catch (error) {
        console.error("❌ Error eliminando dispositivo:", error.message);
        res.status(500).json({ success: false, message: error.message });
    }
};
