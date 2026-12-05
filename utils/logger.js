// Logger simple: los logs informativos solo se muestran fuera de producción.
// console.error y console.warn se usan directamente para errores reales y siempre se muestran.
// Se evalúa NODE_ENV en cada llamada para no depender del orden de carga de dotenv.

// También callan en las pruebas (NODE_ENV=test) para que la salida de npm test sea legible.
const silenciado = () => ['production', 'test'].includes(process.env.NODE_ENV);

export const logger = {
  log: (...args) => {
    if (!silenciado()) console.log(...args);
  },
  info: (...args) => {
    if (!silenciado()) console.info(...args);
  },
  debug: (...args) => {
    if (!silenciado()) console.debug(...args);
  },
};

export default logger;
