// Lista única de orígenes permitidos por CORS (antes estaba duplicada en
// index.js, middlewares/corsUpload.js y routes/incidenciaRoutes.js).
export const allowedOrigins = [
  // Producción
  'https://www.infraexpert.cl',
  'https://infraexpert.cl',
  'https://plantas-frontend.vercel.app',
  'https://plantas-frontend-xly86glqe.vercel.app',
  'https://infraexpert.vercel.app',
  'https://api.infraexpert.cl',
  'http://infraexpert.cl',
  'http://www.infraexpert.cl',
  'http://api.infraexpert.cl',
  'http://infraexpert.vercel.app',

  // Desarrollo
  'http://localhost:3000',
  'http://localhost:5173',
  'http://localhost:8080',

  // Extra desde el entorno, separados por coma (p. ej. el dominio del frontend
  // en Vercel/Netlify): CORS_ORIGINS=https://mi-app.vercel.app,https://otro.cl
  ...(process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean)
];

export const esOrigenPermitido = (origin) => !!origin && allowedOrigins.includes(origin);

export const CORS_ALLOWED_HEADERS = 'Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Auth-Token, x-auth-token, Idempotency-Key';
export const CORS_ALLOWED_METHODS = 'GET, POST, PUT, DELETE, PATCH, OPTIONS';

// Por defecto CORS es estricto: los orígenes que no están en la lista no
// reciben Access-Control-Allow-Origin (el navegador bloquea la respuesta).
// CORS_ESTRICTO=false vuelve al comportamiento histórico (reflejar cualquier
// origen con credenciales): solo como salida de emergencia si un dominio
// legítimo del frontend quedó fuera de la lista.
const corsEstricto = () => process.env.CORS_ESTRICTO !== 'false';

// Pone las cabeceras CORS. Las peticiones sin Origin (curl, Postman,
// servidor a servidor) no necesitan CORS.
export const aplicarCabecerasCors = (req, res) => {
  const origin = req.headers.origin;
  if (esOrigenPermitido(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  } else if (origin) {
    console.warn(`⚠️ [CORS] Origen no listado: ${origin}`);
    if (!corsEstricto()) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', CORS_ALLOWED_METHODS);
  res.setHeader('Access-Control-Allow-Headers', CORS_ALLOWED_HEADERS);
};
