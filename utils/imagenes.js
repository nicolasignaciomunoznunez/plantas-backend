import { tipoMimeImagen } from "./archivos.js";

// Envía los bytes de una foto guardada en la BD con su Content-Type real.
// Una foto no cambia nunca (se borra y se sube otra, con otro id), así que
// el cliente puede guardarla en caché mucho tiempo. "private": la imagen
// requiere sesión y no debe quedar en cachés compartidas.
export const enviarImagen = (res, datos) => {
    if (!Buffer.isBuffer(datos) || datos.length === 0) {
        return res.status(404).json({ success: false, message: "Foto no encontrada" });
    }
    res.set({
        "Content-Type": tipoMimeImagen(datos) || "application/octet-stream",
        "Content-Length": datos.length,
        "Cache-Control": "private, max-age=2592000, immutable",
        "X-Content-Type-Options": "nosniff"
    });
    return res.status(200).end(datos);
};
