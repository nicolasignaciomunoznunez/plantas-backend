// services/expoPush.js - Envío de notificaciones push con el servicio de Expo
// https://docs.expo.dev/push-notifications/sending-notifications/
//
// Sin dependencias: POST JSON a la API de Expo, en lotes de 100 mensajes.
// Los tokens que Expo responde como DeviceNotRegistered se borran de la BD.
// EXPO_ACCESS_TOKEN es opcional (solo si se activa "push security" en Expo).
import { DispositivoPush } from "../models/dispositivoPushModel.js";
import { logger } from "../utils/logger.js";

const URL_EXPO = "https://exp.host/--/api/v2/push/send";
const TAMANO_LOTE = 100;
const TIEMPO_MAXIMO_MS = 10000;

export const esTokenExpo = (token) =>
    typeof token === "string" && token.length <= 255 && /^Expo(nent)?PushToken\[[^\]\s]+\]$/.test(token);

const enLotes = (lista, tamano) => {
    const lotes = [];
    for (let i = 0; i < lista.length; i += tamano) lotes.push(lista.slice(i, i + tamano));
    return lotes;
};

const enviarLote = async (mensajes) => {
    const cabeceras = {
        "Accept": "application/json",
        "Accept-Encoding": "gzip, deflate",
        "Content-Type": "application/json"
    };
    if (process.env.EXPO_ACCESS_TOKEN) cabeceras.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;

    const respuesta = await fetch(URL_EXPO, {
        method: "POST",
        headers: cabeceras,
        body: JSON.stringify(mensajes),
        signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS)
    });
    if (!respuesta.ok) {
        throw new Error(`Expo Push respondió ${respuesta.status}`);
    }
    const { data = [] } = await respuesta.json();
    return data; // un ticket por mensaje, en el mismo orden
};

const ExpoPush = {
    // mensajes: [{ to, title, body, data }]. Devuelve { enviados, fallidos, tokensBorrados }.
    async enviar(mensajes) {
        const validos = mensajes.filter((m) => esTokenExpo(m.to));
        let enviados = 0;
        let fallidos = 0;
        const noRegistrados = [];

        for (const lote of enLotes(validos, TAMANO_LOTE)) {
            try {
                const tickets = await enviarLote(lote.map((m) => ({ sound: "default", ...m })));
                tickets.forEach((ticket, i) => {
                    if (ticket?.status === "ok") {
                        enviados += 1;
                        return;
                    }
                    fallidos += 1;
                    if (ticket?.details?.error === "DeviceNotRegistered") noRegistrados.push(lote[i].to);
                });
            } catch (error) {
                fallidos += lote.length;
                console.error("❌ [PUSH] Error enviando lote:", error.message);
            }
        }

        let tokensBorrados = 0;
        if (noRegistrados.length) {
            tokensBorrados = await DispositivoPush.eliminarTokens(noRegistrados);
            logger.log(`📱 [PUSH] ${tokensBorrados} tokens no registrados borrados`);
        }
        return { enviados, fallidos, tokensBorrados };
    }
};

export default ExpoPush;
