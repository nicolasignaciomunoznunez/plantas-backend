import { limitarConcurrencia } from "./limitarConcurrencia.js";

// Un solo límite compartido por los PDF que incluyen fotos (incidencias y
// mantenimientos). Prueba de carga con 512 MB: 10 a la vez usaban ~460 MB y
// 20 tumbaban el proceso. PDF_MAX_SIMULTANEOS permite ajustarlo.
const maximo = Number(process.env.PDF_MAX_SIMULTANEOS) > 0 ? Number(process.env.PDF_MAX_SIMULTANEOS) : 2;

export const limitarPdfConFotos = limitarConcurrencia({
  maximo,
  enEspera: 10,
  mensaje: 'Se están generando muchos reportes en este momento. Intenta nuevamente en unos segundos.'
});
