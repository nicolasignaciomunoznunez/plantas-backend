// Limita cuántas peticiones de un tipo se procesan a la vez (p. ej. PDFs con
// fotos, que cargan todas las imágenes en memoria). Las que sobran esperan en
// una cola corta; si la cola está llena responde 503 para que el cliente
// reintente, en vez de que el proceso se quede sin memoria (Render Free: 512 MB).
export const limitarConcurrencia = ({ maximo, enEspera = 10, mensaje }) => {
  let activos = 0;
  const cola = [];

  const liberar = () => {
    activos--;
    // Despertar a la siguiente petición que siga conectada
    while (cola.length > 0) {
      const siguiente = cola.shift();
      if (!siguiente.cancelada) {
        siguiente.iniciar();
        return;
      }
    }
  };

  const middleware = (req, res, next) => {
    const iniciar = () => {
      activos++;
      // 'close' se emite al terminar la respuesta o si el cliente corta
      res.once('close', liberar);
      next();
    };

    if (activos < maximo) return iniciar();

    if (cola.length >= enEspera) {
      res.set('Retry-After', '10');
      return res.status(503).json({
        success: false,
        message: mensaje || 'El servidor está ocupado. Intenta nuevamente en unos segundos.'
      });
    }

    const pendiente = { iniciar, cancelada: false };
    cola.push(pendiente);
    res.once('close', () => { pendiente.cancelada = true; });
  };

  // Para pruebas y diagnóstico
  middleware.estado = () => ({ activos, enEspera: cola.filter((p) => !p.cancelada).length });
  return middleware;
};
