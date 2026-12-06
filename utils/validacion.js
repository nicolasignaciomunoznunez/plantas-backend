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

export const ESTADOS_COTIZACION = ['borrador', 'enviada', 'aprobada', 'rechazada', 'vencida'];
export const DESTINOS_COTIZACION = ['incidencia', 'mantenimiento'];

// Ítems de cotización: 1 a 100, cada uno { descripcion, cantidad > 0, unidad, precio_unitario >= 0 }.
// Precios netos en pesos (CLP): se aceptan enteros.
export const validarItemsCotizacion = (items) => {
    if (!Array.isArray(items) || items.length === 0) return 'La cotización debe tener al menos un ítem';
    if (items.length > 100) return 'La cotización no puede tener más de 100 ítems';
    for (const [i, item] of items.entries()) {
        const n = i + 1;
        if (!item || typeof item !== 'object') return `Ítem ${n}: formato inválido`;
        if (typeof item.descripcion !== 'string' || !item.descripcion.trim()) return `Ítem ${n}: descripcion es requerida`;
        if (item.descripcion.trim().length > 500) return `Ítem ${n}: descripcion no puede superar 500 caracteres`;
        const cantidad = Number(item.cantidad);
        if (!Number.isFinite(cantidad) || cantidad <= 0 || cantidad > 99999999) return `Ítem ${n}: cantidad debe ser un número mayor que 0`;
        if (typeof item.unidad !== 'string' || !item.unidad.trim()) return `Ítem ${n}: unidad es requerida`;
        if (item.unidad.trim().length > 100) return `Ítem ${n}: unidad no puede superar 100 caracteres`;
        const precio = Number(item.precio_unitario);
        if (item.precio_unitario === '' || item.precio_unitario === null || !Number.isInteger(precio) || precio < 0 || precio > 1e12) {
            return `Ítem ${n}: precio_unitario debe ser un entero en pesos mayor o igual a 0`;
        }
    }
    return null;
};
