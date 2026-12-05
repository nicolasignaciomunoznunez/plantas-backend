// Validaciones compartidas por los controladores: devuelven un mensaje de
// error para responder 400, o null si el dato es válido.

export const ESTADOS_INCIDENCIA = ['pendiente', 'en_progreso', 'resuelto'];
export const ESTADOS_MANTENIMIENTO = ['pendiente', 'en_progreso', 'completado'];
export const TIPOS_MANTENIMIENTO = ['preventivo', 'correctivo'];
export const TIPOS_REPORTE = ['general', 'incidencias', 'mantenimiento', 'rendimiento', 'calidad'];
export const PERIODOS_REPORTE = ['diario', 'semanal', 'mensual', 'trimestral', 'anual'];

export const validarEnum = (valor, permitidos, campo) =>
    permitidos.includes(valor)
        ? null
        : `${campo} inválido. Valores permitidos: ${permitidos.join(', ')}`;

// Materiales: arreglo de { <campoNombre>, cantidad > 0, unidad, costo >= 0 opcional }.
// Incidencias usan `nombre` y mantenimientos `material_nombre` (lo que envía el frontend).
export const validarMateriales = (materiales, campoNombre = 'nombre') => {
    if (!Array.isArray(materiales)) return 'materiales debe ser un arreglo';
    for (const [i, m] of materiales.entries()) {
        const n = i + 1;
        if (!m || typeof m !== 'object') return `Material ${n}: formato inválido`;
        if (typeof m[campoNombre] !== 'string' || !m[campoNombre].trim()) return `Material ${n}: ${campoNombre} es requerido`;
        const cantidad = Number(m.cantidad);
        if (!Number.isFinite(cantidad) || cantidad <= 0) return `Material ${n}: cantidad debe ser un número mayor que 0`;
        if (typeof m.unidad !== 'string' || !m.unidad.trim()) return `Material ${n}: unidad es requerida`;
        if (m.costo !== undefined && m.costo !== null && m.costo !== '') {
            const costo = Number(m.costo);
            if (!Number.isFinite(costo) || costo < 0) return `Material ${n}: costo debe ser un número mayor o igual a 0`;
        }
    }
    return null;
};
