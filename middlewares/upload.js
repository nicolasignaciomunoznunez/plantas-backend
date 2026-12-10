import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import crypto from 'crypto';
import { TAMANO_MAXIMO_FOTO, MAX_FOTO_MB } from '../utils/archivos.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ✅ Crear directorios si no existen
const ensureDirExists = (dirPath) => {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
    }
};

// ✅ Configurar almacenamiento para fotos de incidencias
const storageIncidencias = multer.diskStorage({
    destination: (req, file, cb) => {
        const uploadsDir = path.join(__dirname, '../uploads/incidencias');
        ensureDirExists(uploadsDir);
        cb(null, uploadsDir);
    },
    filename: (req, file, cb) => {
        // Generar nombre único
        const uniqueName = `incidencia-${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
        cb(null, uniqueName);
    }
});

// ✅ Configurar almacenamiento para fotos de mantenimientos
const storageMantenimientos = multer.diskStorage({
    destination: (req, file, cb) => {
        const uploadsDir = path.join(__dirname, '../uploads/mantenimientos');
        ensureDirExists(uploadsDir);
        cb(null, uploadsDir);
    },
    filename: (req, file, cb) => {
        // Generar nombre único
        const uniqueName = `mantenimiento-${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
        cb(null, uniqueName);
    }
});

// ✅ Filtrar solo imágenes (el contenido real se valida por firma en el controlador)
const fileFilter = (req, file, cb) => {
    const extname = /^\.(jpe?g|png|gif|webp)$/.test(path.extname(file.originalname).toLowerCase());
    const mimetype = /^image\/(jpeg|png|gif|webp)$/.test(file.mimetype);

    if (mimetype && extname) {
        return cb(null, true);
    } else {
        cb(new Error('Solo se permiten imágenes (JPEG, PNG, GIF, WEBP)'));
    }
};

// ✅ Configurar Multer para incidencias
const uploadIncidencias = multer({
    storage: storageIncidencias,
    limits: {
        fileSize: TAMANO_MAXIMO_FOTO, // MAX_FOTO_MB (default 10MB)
        files: 10 // Máximo 10 archivos
    },
    fileFilter: fileFilter
});

// ✅ Configurar Multer para mantenimientos
const uploadMantenimientos = multer({
    storage: storageMantenimientos,
    limits: {
        fileSize: TAMANO_MAXIMO_FOTO, // MAX_FOTO_MB (default 10MB)
        files: 10 // Máximo 10 archivos
    },
    fileFilter: fileFilter
});

// ✅ Middlewares para incidencias
export const uploadIncidenciasMultiple = uploadIncidencias.array('fotos', 10);

// ✅ Middlewares para mantenimientos
export const uploadMantenimientosMultiple = uploadMantenimientos.array('fotos', 10);

// ✅ Middleware único para subida básica (backward compatibility)
export const uploadMultiple = uploadIncidencias.array('fotos', 10);

// ✅ Middleware para manejo de errores de Multer
export const handleUploadError = (error, req, res, next) => {
    if (error instanceof multer.MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({
                success: false,
                message: `El archivo es demasiado grande (máximo ${MAX_FOTO_MB}MB)`
            });
        }
        if (error.code === 'LIMIT_FILE_COUNT') {
            return res.status(400).json({
                success: false,
                message: 'Demasiados archivos (máximo 10)'
            });
        }
        if (error.code === 'LIMIT_UNEXPECTED_FILE') {
            return res.status(400).json({
                success: false,
                message: 'Campo de archivo inesperado'
            });
        }
    }
    
    if (error?.message?.includes('Solo se permiten imágenes')) {
        return res.status(400).json({
            success: false,
            message: error.message
        });
    }
    
    next(error);
};

// Envuelve un middleware de multer para que sus errores (tipo de archivo, tamaño,
// cantidad) respondan 400 en vez de llegar al manejador global como 500
export const conErroresDeSubida = (middlewareMulter) => (req, res, next) => {
    middlewareMulter(req, res, (error) => {
        if (error) return handleUploadError(error, req, res, next);
        next();
    });
};

// ✅ Exportar configuraciones específicas
export { 
    uploadIncidencias, 
    uploadMantenimientos 
};