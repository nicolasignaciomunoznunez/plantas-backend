// Intercepta ExpoPush.enviar: guarda los mensajes en memoria y nada sale a internet.
import ExpoPush from "../../services/expoPush.js";

export const enviarOriginal = ExpoPush.enviar;
export const pushEnviados = [];

ExpoPush.enviar = async (mensajes) => {
  pushEnviados.push(...mensajes);
  return { enviados: mensajes.length, fallidos: 0, tokensBorrados: 0 };
};
