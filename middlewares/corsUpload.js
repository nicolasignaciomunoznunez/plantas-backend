// corsUpload.js - CORS + multer para subir fotos de incidencias
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { logger } from "../utils/logger.js";
import { aplicarCabecerasCors } from "../config/cors.js";
import { TAMANO_MAXIMO_FOTO } from "../utils/archivos.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ruta absoluta: no depende del directorio desde el que se lance node
const UPLOAD_DIR = path.join(__dirname, '../uploads/incidencias');

const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        if (!fs.existsSync(UPLOAD_DIR)) {
            fs.mkdirSync(UPLOAD_DIR, { recursive: true });
        }
        cb(null, UPLOAD_DIR);
    },
    filename: function (req, file, cb) {
        // Nombre aleatorio: no se usa el nombre original del cliente en disco
        cb(null, `incidencia-${Date.now()}-${crypto.randomBytes(8).toString('hex')}`);
    }
});

// Solo imágenes. El contenido real se valida por firma en el controlador.
const EXTENSIONES = /^\.(jpe?g|png|gif|webp)$/;
const MIMETYPES = /^image\/(jpeg|png|gif|webp)$/;

const fileFilter = (req, file, cb) => {
    const extname = EXTENSIONES.test(path.extname(file.originalname).toLowerCase());
    const mimetype = MIMETYPES.test(file.mimetype);

    if (extname && mimetype) {
        return cb(null, true);
    }
    cb(new Error('Solo se permiten imágenes (JPEG, PNG, GIF, WEBP)'));
};

export const uploadMultiple = multer({
    storage: storage,
    limits: { fileSize: TAMANO_MAXIMO_FOTO, files: 10 }, // MAX_FOTO_MB por foto, 10 archivos
    fileFilter: fileFilter
}).array('fotos', 10);

// CORS para las rutas de subida (se ejecuta antes de multer)
export const uploadCorsMiddleware = (req, res, next) => {
    aplicarCabecerasCors(req, res);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length, X-Filename');

    if (req.method === 'OPTIONS') {
        logger.log('🛫 [UPLOAD CORS] Preflight request, enviando 200 OK');
        return res.status(200).end();
    }
    next();
};

// Errores de multer
export const handleMulterError = (err, req, res, next) => {
    if (err instanceof multer.MulterError) {
        logger.log('❌ [UPLOAD ERROR] Error de Multer:', err.message);
        return res.status(400).json({
            success: false,
            message: `Error al subir archivo: ${err.message}`
        });
    } else if (err) {
        logger.log('❌ [UPLOAD ERROR] Error general:', err.message);
        return res.status(400).json({
            success: false,
            message: err.message
        });
    }
    next();
};

// Preflight
export const preflightMiddleware = (req, res) => {
    aplicarCabecerasCors(req, res);
    return res.status(200).end();
};
