// Normaliza números de paginación antes de interpolarlos en LIMIT/OFFSET:
// siempre un entero dentro de [min, max] (evita LIMIT gigantes, negativos o NaN).
export const enteroAcotado = (valor, porDefecto, min = 1, max = 1000) => {
    const n = Math.trunc(Number(valor));
    if (!Number.isFinite(n)) return porDefecto;
    return Math.min(max, Math.max(min, n));
};
