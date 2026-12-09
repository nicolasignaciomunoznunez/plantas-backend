import fs from "fs";

// Tamaño máximo por foto en MB (default 10). Las fotos se guardan en la BD:
// en TiDB Cloud cada fila admite como máximo 6 MB, así que allí usar MAX_FOTO_MB=5.
export const MAX_FOTO_MB = Number(process.env.MAX_FOTO_MB) > 0 ? Number(process.env.MAX_FOTO_MB) : 10;
export const TAMANO_MAXIMO_FOTO = MAX_FOTO_MB * 1024 * 1024;

// Firmas (magic bytes) de los formatos de imagen aceptados.
// El mimetype y la extensión los declara el cliente: no bastan.
export const esImagenValida = (buffer) => {
    if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;

    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true;
    // GIF: "GIF87a" / "GIF89a"
    const cabecera = buffer.subarray(0, 6).toString("ascii");
    if (cabecera === "GIF87a" || cabecera === "GIF89a") return true;
    // WEBP: "RIFF" .... "WEBP"
    if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") return true;

    return false;
};

// Content-Type según la firma; null si no es un formato aceptado
export const tipoMimeImagen = (buffer) => {
    if (!esImagenValida(buffer)) return null;
    if (buffer[0] === 0xff) return "image/jpeg";
    if (buffer[0] === 0x89) return "image/png";
    if (buffer[0] === 0x47) return "image/gif";
    return "image/webp";
};

// Responde una foto guardada en la BD. Una foto nunca cambia (borrar y subir
// crea otro id), así que el navegador/app puede guardarla en caché una semana.
export const enviarImagen = (res, buffer) => {
    const tipo = tipoMimeImagen(buffer);
    if (!tipo) {
        return res.status(404).json({ success: false, message: "Foto no disponible" });
    }
    res.set({
        "Content-Type": tipo,
        "Content-Length": buffer.length,
        "Cache-Control": "private, max-age=604800, immutable",
        "X-Content-Type-Options": "nosniff"
    });
    return res.end(buffer);
};

// Borra los archivos temporales de multer de una petición (si existen).
export const borrarArchivosTemporales = (req) => {
    const archivos = Array.isArray(req.files)
        ? req.files
        : Object.values(req.files || {}).flat();
    if (req.file) archivos.push(req.file);

    for (const archivo of archivos) {
        if (archivo?.path) {
            fs.rm(archivo.path, { force: true }, (error) => {
                if (error) console.warn("⚠️ No se pudo borrar el temporal:", archivo.path, error.message);
            });
        }
    }
};

// Middleware global: al terminar la respuesta (éxito, error o conexión cortada)
// borra los temporales de multer. Las fotos se guardan en la BD, no en disco.
export const limpiarArchivosTemporales = (req, res, next) => {
    res.on("close", () => borrarArchivosTemporales(req));
    next();
};
