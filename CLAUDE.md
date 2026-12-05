# CLAUDE.md — InfraExpert Backend

Contexto del proyecto para retomar el trabajo en sesiones futuras. Léelo antes de tocar código y respeta las convenciones descritas aquí.

## Qué es

**InfraExpert** es la API REST de un sistema de gestión de plantas industriales (plantas de agua: nivel, presión, turbidez, cloro, energía). Gestiona plantas, datos de sensores, incidencias, mantenimientos (preventivos/correctivos con checklist), reportes PDF, dashboard y un formulario de contacto público.

- Producción: `https://infraexpert.cl` / `https://api.infraexpert.cl` (detrás de Nginx, `trust proxy` configurado).
- Frontend: React/Vite en Vercel (`infraexpert.vercel.app`, `plantas-frontend*.vercel.app`) y `www.infraexpert.cl`.
- Repo: `github.com/nicolasignaciomunoznunez/plantas-backend`, rama principal `main`. **La raíz del repo git es esta carpeta `backend/`**, no `plantas-backend/`.
- Idioma: todo el código, mensajes y nombres están en **español**. Mantenerlo así.

## Stack

| Pieza | Uso |
|---|---|
| Node.js ≥ 18, ESM (`"type": "module"`) | Siempre `import`/`export`, con extensión `.js` en imports relativos |
| Express 4.18 | Servidor HTTP |
| mysql2/promise | Pool de conexiones, SQL crudo parametrizado (sin ORM) |
| jsonwebtoken + bcryptjs | Auth JWT, hash de contraseñas (10 rondas) |
| cookie-parser | Cookie `token` HTTP-only |
| multer 2 | Subida de fotos |
| pdfkit | Generación de PDFs (reportes, incidencias, mantenimientos) |
| nodemailer | Emails vía SMTP de Brevo (`services/BrevoService.js`) |
| helmet, compression, express-rate-limit, cors | Seguridad y middleware |
| nodemon (dev) | Recarga en desarrollo |

`@sendgrid/mail` está en `package.json` pero **no se usa** (se migró a Brevo).

## Comandos

Ejecutar todo desde `backend/`:

```bash
npm install
npm run dev     # nodemon index.js
npm start       # node index.js (producción)
npm run seed    # crea el superadmin (db/seed.js)
```

No hay tests ni linter configurados (`npm test` falla a propósito).

Crear la BD: `mysql -u root -p < db/schema.sql`. **Ojo:** el schema crea/usa `infraexpert_db`, pero la BD real se llama `infraexpertdb` (sin guion bajo). La app usa siempre `MYSQLDATABASE`; si ejecutas el schema, ajusta el nombre.

## Variables de entorno (`.env`)

| Variable | Uso |
|---|---|
| `PORT` | Puerto (default 8080) |
| `NODE_ENV` | `development` / `production` (afecta `secure` de cookie, rate limit y detalle de errores) |
| `MYSQLHOST`, `MYSQLPORT`, `MYSQLUSER`, `MYSQLPASSWORD`, `MYSQLDATABASE` | MySQL (defaults: localhost, 3306, root, '', infraexpertdb) |
| `JWT_SECRET` | Firma de JWT |
| `JWT_EXPIRES_IN` | Vida del token (default `15d`) |
| `CLIENT_URL` | URL del frontend (links de reset de contraseña) |
| `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_APP_PASSWORD` | SMTP Brevo (default `smtp-relay.brevo.com:587`) |
| `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME` | Remitente |
| `CONTACT_EMAIL` | Destino del formulario de contacto |
| `API_URL`, `EMAIL_SERVICE` | Opcionales, solo informativos en `/api/config` |

Nunca escribir valores reales de estas variables en código, commits ni en este archivo.

## Estructura

```
backend/
  index.js                 # App Express: CORS manual, helmet, rate limit, estáticos, rutas, 404, error handler
  config/emailConfig.js    # Wrapper legacy sobre BrevoService (compatibilidad)
  db/
    connectDB.js           # Pool mysql2 (export `pool` y default) + testConnection()
    schema.sql             # Definición de tablas
    seed.js                # Inserta superadmin (admin@infraexpert.cl)
  models/                  # Clases con métodos estáticos sobre pool.execute()
  controllers/             # Handlers async (req, res) exportados como funciones
  routes/                  # Routers Express: middleware + controlador
  middlewares/
    verificarToken.js      # Auth JWT y roles
    verificarPlantaRol.js  # Filtro de plantas por usuario + restricción de creación de plantas
    upload.js              # Multer (incidencias / mantenimientos), solo imágenes
    corsUpload.js          # CORS + multer específicos para subir fotos de incidencias
  services/BrevoService.js # EmailService (clase estática con plantillas HTML)
  utils/generarTokenYEstablecerCookie.js  # JWT + cookie
  utils/logger.js          # logger.log/info/debug: silenciados en producción
  utils/otp.js             # Código OTP (crypto.randomInt), hash SHA-256, comparación en tiempo constante, límites
  uploads/                 # incidencias/, mantenimientos/, usuarios/ (servido en /uploads/*)
```

## Base de datos

Tablas (InnoDB, utf8mb4). Las columnas mezclan camelCase y snake_case: **respetar el nombre exacto de cada tabla**.

| Tabla | Columnas clave | Relaciones |
|---|---|---|
| `users` | `nombre`, `email` (único), `password_hash`, `rol` ENUM(superadmin, admin, tecnico, cliente), `isVerified`, `verificationToken` (**hash SHA-256** del código de 6 dígitos), `verificationTokenExpiresAt`, `verificationAttempts`, `resetToken` (**hash SHA-256** del token), `resetTokenExpiresAt`, `passwordChangedAt`, `lastLogin`, `createdAt`, `updatedAt` | |
| `plants` | `nombre`, `ubicacion` | |
| `usuario_plantas` | `usuario_id`, `planta_id`; único (usuario_id, planta_id). **Sin `tipo_usuario`**: técnico/cliente se deriva de `users.rol` con JOIN (los modelos devuelven `u.rol AS tipo_usuario` por compatibilidad) | N:M users↔plants |
| `plant_data` | `plantId`, `nivelLocal`, `presion`, `turbidez`, `cloro`, `energia`, `timestamp`; índice (plantId, timestamp) | → plants |
| `incidencias` | `plantId`, `userId`, `titulo`, `descripcion`, `estado` ENUM(pendiente, en_progreso, resuelto), `fechaReporte`, `fechaResolucion`, `resumenTrabajo`, `tecnico_completo_id` (lo graba `completarIncidencia` con `req.usuarioId`); índice (plantId, estado, fechaReporte) | → plants, users |
| `incidencia_fotos` | `incidencia_id`, `tipo` ENUM(antes, despues), `ruta_archivo`, `descripcion`, `datos_imagen` LONGBLOB | → incidencias |
| `incidencia_materiales` | `incidencia_id`, `material_nombre`, `cantidad`, `unidad`, `costo` | → incidencias |
| `mantenimientos` | `plantId`, `userId`, `tipo` ENUM(preventivo, correctivo), `descripcion`, `fechaProgramada`, `fechaRealizada`, `estado` ENUM(pendiente, en_progreso, completado); índice (estado, fechaProgramada) | → plants, users |
| `mantenimiento_checklist` | `mantenimientoId`, `item`, `completado`, `observaciones` | → mantenimientos |
| `mantenimiento_fotos` | `mantenimiento_id`, `tipo`, `ruta_archivo`, `descripcion`, `datos_imagen` | → mantenimientos |
| `mantenimiento_materiales` | `mantenimiento_id`, `material_nombre`, `cantidad`, `unidad`, `costo` | → mantenimientos |
| `reportes` | `plantId`, `generadoPor`, `fecha`, `tipo` ENUM(general, incidencias, mantenimiento, rendimiento, calidad), `periodo` ENUM(diario…anual), `titulo`, `descripcion`, `rutaArchivo` | → plants, users |

FK hacia `plants` y de tablas hijas (fotos, materiales, checklist, `usuario_plantas`): `ON DELETE CASCADE`. FK hacia `users` que guardan historial (`incidencias.userId`, `mantenimientos.userId`, `reportes.generadoPor`): `ON DELETE RESTRICT`, para que borrar un usuario no borre su historial; `Usuario.eliminar` devuelve un mensaje claro si falla por eso. `tecnico_completo_id`: `SET NULL`.

**Migraciones:** `schema.sql` describe la BD desde cero. Los cambios sobre una BD existente van en `db/migraciones/AAAA-MM-DD_descripcion.sql` (ejecutar a mano, con backup previo). `2026-12-05_normalizacion.sql`: RESTRICT en FK a users, elimina `usuario_plantas.tipo_usuario` (deja copia en `usuario_plantas_backup_20261205`) e `incidencias.fechaCompletado`, y añade los índices anteriores. Debe desplegarse junto con el código que ya no usa esas columnas. `2026-12-05_seguridad_otp.sql`: añade `verificationAttempts` y `passwordChangedAt`, amplía `verificationToken` a 64 y anula los códigos/tokens pendientes en texto plano; desplegar junto con el código del OTP seguro.

Las **fotos se guardan como BLOB en la BD** (`datos_imagen`): multer escribe el archivo temporal, el controlador lo lee con `fs.readFileSync`, lo inserta y borra el temporal. `ruta_archivo` es solo referencial.

## Convenciones de código

### Modelos (`models/*Model.js`)
- `export class Nombre { constructor(row) {...} static async metodo() {...} }` — exportación **nombrada** (`import { Usuario } from "../models/usuarioModel.js"`).
- Nombres en español: `crear`, `buscarPorId`, `obtenerTodas/obtenerTodos`, `obtenerPorPlanta`, `actualizar`, `cambiarEstado`, `eliminar`, `buscarCompletaPorId`, `subirFotos`, `agregarMateriales`, `obtenerResumenDashboard`…
- Siempre `pool.execute(sql, params)` con placeholders `?`. `LIMIT/OFFSET` se interpolan tras validar con `Number()` (mysql2 no acepta `?` ahí con `execute`).
- `actualizar` usa una lista blanca `camposPermitidos` y arma el `SET` dinámico.
- Los filtros llegan como objeto `filtros` con `plantaIds` (del middleware) y se traducen a `plantId IN (?,?,…)`.
- Errores: `try/catch` → `throw new Error(\`Error al … : ${error.message}\`)`.
- Las filas se devuelven como instancias (`new Clase(row)`); los JOIN añaden alias como `plantaNombre`, `usuarioNombre`.

### Controladores (`controllers/*Controller.js`)
- `export const accion = async (req, res) => { try {...} catch (error) {...} }`. (Excepción: `contactController` es una clase estática con alias exportados.)
- Respuesta siempre `{ success: boolean, message: string, ...datos }` con códigos 200/201/400/401/403/404/500.
- El usuario autenticado está en `req.usuarioId` y `req.usuario`; el filtro de plantas en `req.filtrosPlanta.plantaIds`.
- Validaciones manuales en el controlador (sin librerías de validación).
- Logging abundante con emojis (`✅`, `❌`, `🔍`…). Es el estilo del proyecto.
- **Logs informativos: usar `logger.log/info/debug`** de `utils/logger.js` (`import { logger } from "../utils/logger.js"`), nunca `console.log`: no imprimen nada con `NODE_ENV=production`. `console.error` y `console.warn` se usan directo para errores reales y siempre se ven. Excepción: `db/seed.js` (script CLI).

### Rutas (`routes/*Routes.js`)
- `const router = express.Router(); router.use(verificarToken); … export default router;`
- Cadena típica: `verificarRol([...])` → `filtrarPlantasPorRol()` → (multer) → controlador.
- Cuidado con el orden: una ruta nueva de un solo segmento (p. ej. `GET /algo`) debe declararse **antes** de `GET /:id`, o Express la capturará como un id.

## Autenticación y autorización

- Login genera JWT con payload `{ usuarioId }` (**no** `userId`), lo guarda en cookie `token` (httpOnly, sameSite strict, secure en producción, 15 días) **y** lo devuelve en el body para usarlo como `Authorization: Bearer <token>`.
- El middleware lee primero el header `Authorization` y luego la cookie.
- Registro: crea usuario **siempre con `rol = 'cliente'`** (el `rol` del body se ignora; los roles solo los cambia el superadmin con `PUT /usuarios/:usuarioId/rol`). Contraseña mínima de 8 caracteres en registro, reset y cambio.
- El registro devuelve JWT y cookie, pero **`verificarToken` responde 403 `{ code: "EMAIL_NO_VERIFICADO" }` mientras `isVerified` sea falso** y `verificarTokenOpcional` lo trata como no autenticado. El login también exige `isVerified` (403 con el mismo `code`, solo si la contraseña es correcta).
- OTP de verificación (`utils/otp.js`): 6 dígitos con `crypto.randomInt`, válido **15 min**, guardado como hash SHA-256 y comparado con `timingSafeEqual`. **Máximo 5 intentos** por código (`consumirIntentoVerificacion` incrementa de forma atómica antes de comparar). Se borra al verificar.
- `POST /verificar-email` recibe `{ email, code }`; si no viene `email`, identifica al usuario por el JWT del registro. Todos los fallos devuelven el mismo mensaje genérico.
- `POST /reenviar-codigo` (`{ email }` o JWT del registro): genera un código nuevo y reinicia intentos, como máximo uno cada 60 s; responde siempre lo mismo (no revela si el email existe).
- Reset de contraseña: token de 32 bytes aleatorios en el link a `CLIENT_URL`; en BD se guarda su hash. 1 h, un solo uso.
- Cambiar o restablecer la contraseña fija `passwordChangedAt`: los JWT con `iat` anterior dejan de valer (401). `POST /cambiar-password` emite un token nuevo (cookie y body).
- Nunca usar `Math.random()` para códigos o tokens, ni guardarlos en claro.

Roles: `superadmin > admin > tecnico > cliente`.

| Middleware | Archivo | Efecto |
|---|---|---|
| `verificarToken` | verificarToken.js | 401 si no hay token válido; setea `req.usuarioId`, `req.usuario` |
| `verificarTokenOpcional` | verificarToken.js | Nunca bloquea; usuario o `null` |
| `verificarRol(roles)` | verificarToken.js | 403 si el rol no está en la lista. **superadmin siempre pasa** |
| `autenticarYAutorizar(roles)` | verificarToken.js | `[verificarToken, verificarRol(roles)]` |
| `filtrarPlantasPorRol()` | verificarPlantaRol.js | superadmin: sin filtro; admin/tecnico/cliente: `req.filtrosPlanta.plantaIds` desde `usuario_plantas` |
| `prevenirCreacionPlantas()` | verificarPlantaRol.js | Solo superadmin crea plantas |

## Endpoints

Prefijo `/api`. Todo excepto auth pública, contacto y diagnóstico requiere token.

**`/auth`**: `POST /registrar`, `POST /verificar-email`, `POST /reenviar-codigo`, `POST /iniciar-sesion`, `POST /olvide-contraseña`, `POST /restablecer-contraseña/:token` (públicas, con rate limit propio, ver abajo); `GET /verificar-autenticacion` (token opcional); `GET|PUT /perfil`, `POST /cambiar-password`, `POST /cerrar-sesion`; `GET /usuarios` (superadmin, admin); `PUT /usuarios/:usuarioId/rol` (superadmin).

**`/plantas`**: `GET /`, `GET /:id`, `GET /:id/completa` (filtradas); `GET /cliente/:clienteId`, `PUT /:id`, `DELETE /:id`, `POST /asignar`, `GET /usuario/:usuarioId`, `POST /:id/asignar-tecnicos`, `POST /:id/asignar-clientes` (superadmin, admin); `POST /` (solo superadmin); `GET /completas/completas` (superadmin).

**`/datos-planta`**: `POST /` (admin, tecnico); `GET /planta/:plantId`, `GET /planta/:plantId/rango`, `GET /ultimos`.

**`/incidencias`**: `GET /`, `POST /`, `GET /:id`, `GET /:id/completa`, `GET /:id/reporte-pdf`, `GET /planta/:plantId`, `GET /estado/:estado`, `GET /resumen/dashboard`; (admin, tecnico) `PUT /:id`, `PATCH /:id/estado`, `PUT /:id/completar`, `POST /:id/fotos` (multer campo `fotos`, máx. 10), `DELETE /:id/fotos/:fotoId`, `POST /:id/materiales`, `DELETE /:id/materiales/:materialId`; (admin) `DELETE /:id`. Rutas de prueba: `GET /test/cors`, `POST /test/upload`.

**`/mantenimientos`**: `GET /`, `GET /resumen/dashboard`, `GET /:id`, `GET /:id/completo`, `GET /planta/:plantId`, `GET /tecnico/:userId`, `GET /:id/reporte-pdf`; (admin, tecnico) `POST /`, `POST /:id/iniciar`, `POST /:id/completar` (con fotos), `PUT /:id`, `PATCH /:id/estado`, `POST /:id/checklist`, `PUT /checklist/:itemId`, `POST /:id/fotos`, `DELETE /:id/fotos/:fotoId`, `POST|DELETE` materiales; (admin) `DELETE /:id`.

**`/reportes`**: `POST /` (admin, tecnico); `GET /`, `GET /:id`, `GET /planta/:plantId`, `GET /usuario/:usuarioId`, `GET /descargar/:id` (PDF generado al vuelo con pdfkit); `DELETE /:id` (admin).

**`/dashboard`**: `GET /metricas`, `GET /plantas`, `GET /completo`, `DELETE /cache`, `GET /cache/estado`. Usa una **caché en memoria por usuario** (TTL 5 min) en `dashboardController.js`; se pierde al reiniciar y no se comparte entre instancias.

**`/contact`** (público, rate limit 5 req / 15 min): `POST /send`, `GET /test`, `GET /health`, `POST /test-email`.

**Diagnóstico**: `GET /` (índice), `GET /api/health` (BD + email), `GET /api/config`, `GET /api/email-status`.

Rate limit global en `/api/`: 100 req / 15 min en producción, 1000 en desarrollo. En `authRoutes.js`, por IP y ventana de 15 min (x10 fuera de producción): registro 5; verificar/reenviar código, olvido y restablecimiento 10 compartidos; login 10 intentos fallidos.

## CORS

La lista `allowedOrigins` está **duplicada** en `index.js`, `middlewares/corsUpload.js` y el `router.options("*")` de `incidenciaRoutes.js`. Si agregas un dominio, actualiza los tres. Actualmente los orígenes no listados también se aceptan (solo se loguean).

## Problemas conocidos (no corregidos)

Detectados durante el análisis; corregirlos solo si se pide.

1. **`.env` quedó en el historial de git.** El `.gitignore` estaba en UTF-16 y git no lo aplicaba; se reescribió en UTF-8 (2026-12-05) y `.env`/`node_modules/` ya no se versionan, pero el `.env` sigue en commits antiguos que ya están en GitHub. Rotar los secretos (JWT_SECRET, contraseña MySQL, clave SMTP de Brevo).
2. `schema.sql` usa el nombre `infraexpert_db` en vez de `infraexpertdb`.
3. `corsUpload.js` guarda en la ruta relativa `uploads/incidencias/` (depende del directorio desde donde se lance node), mientras que `upload.js` usa una ruta absoluta.
4. `seed.js` tiene la contraseña del superadmin en el código y la imprime por consola: cambiarla tras el primer login.
5. `@sendgrid/mail` es una dependencia sin uso.
6. `PUT /auth/perfil` permite cambiar el email sin volver a verificarlo.
7. Pendientes de la revisión de normalización (2026-12-05): fotos como LONGBLOB en la BD (mejor disco/S3 + ruta), materiales en texto libre sin catálogo, timestamps duplicados (`reportes.fecha`/`createdAt`, `plant_data.createdAt`/`updatedAt`), nombres camelCase/snake_case mezclados, sin `CHECK` (cantidad > 0, costo >= 0) y `mantenimientos.userId` que en realidad es el técnico asignado.

## Al hacer cambios

- Mantener el patrón modelo (SQL) → controlador (validación + respuesta) → ruta (middlewares).
- Toda ruta nueva que toque datos de una planta debe pasar por `filtrarPlantasPorRol()` y el modelo debe respetar `filtros.plantaIds`.
- Nuevas tablas: agregarlas a `db/schema.sql` y documentarlas aquí.
- No commitear secretos. No cambiar el payload del JWT (`usuarioId`): el frontend depende de él.
