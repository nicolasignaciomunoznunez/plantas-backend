// Logger simple: los logs informativos solo se muestran fuera de producción.
// console.error y console.warn se usan directamente para errores reales y siempre se muestran.
// Se evalúa NODE_ENV en cada llamada para no depender del orden de carga de dotenv.

const esProduccion = () => process.env.NODE_ENV === 'production';

export const logger = {
  log: (...args) => {
    if (!esProduccion()) console.log(...args);
  },
  info: (...args) => {
    if (!esProduccion()) console.info(...args);
  },
  debug: (...args) => {
    if (!esProduccion()) console.debug(...args);
  },
};

export default logger;
