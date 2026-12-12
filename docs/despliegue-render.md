# Desplegar gratis: Render (API) + TiDB Cloud (MySQL) + Vercel (frontend)

Guía paso a paso para dejar el backend funcionando sin pagar. Tú creas las
cuentas y escribes las claves; nada de esto va en el repositorio.

| Pieza | Servicio gratis | Límites que importan |
|---|---|---|
| API Node/Express | **Render** (plan Free) | Se duerme tras 15 min sin uso; la primera petición después tarda ~1 min. Bloquea los puertos SMTP 25, 465 y 587. |
| Base de datos | **TiDB Cloud Starter** (compatible con MySQL) | 5 GiB y 50 M "Request Units" al mes. Cada fila admite como máximo 6 MB (por eso las fotos se limitan a 5 MB). |
| Frontend Vite | **Vercel** (o Netlify) | Sin límites relevantes para este proyecto. |
| Correo | **Brevo** (el que ya usas) | Se usa el puerto 2525, que Render no bloquea. |

> Aiven ya no ofrece MySQL gratis (solo PostgreSQL), por eso se usa TiDB.
> El código se probó con la suite completa (`npm test`) contra TiDB y contra MySQL 8.

---

## 1. Base de datos en TiDB Cloud

1. Crea una cuenta en <https://tidbcloud.com> (sirve con Google o GitHub).
2. **Create Cluster → Starter** (gratis). Región: **AWS N. Virginia (us-east-1)**,
   la más cercana a Chile y la misma región que usa `render.yaml`.
3. Cuando esté listo, pulsa **Connect**:
   - *Connect With*: **General**.
   - Pulsa **Generate Password** y guárdala (solo se muestra una vez).
   - Anota **Host** (algo como `gateway01.us-east-1.prod.aws.tidbcloud.com`),
     **Port** (`4000`) y **User** (algo como `xxxxxxxx.root`, con el prefijo incluido).

### 1.1 Crear las tablas

`db/schema.sql` ya incluye todas las migraciones de `db/migraciones/`
(normalización, OTP seguro, cotizaciones y solicitudes de cotización).
**En una BD nueva solo hay que cargar el schema**; las migraciones son para
actualizar una BD que ya existía y no hacen falta aquí.

Desde tu PC, en la carpeta del backend (PowerShell), con los datos de TiDB:

```powershell
$env:MYSQLHOST="gateway01.us-east-1.prod.aws.tidbcloud.com"
$env:MYSQLPORT="4000"
$env:MYSQLUSER="xxxxxxxx.root"
$env:MYSQLPASSWORD="la-password-de-tidb"
$env:MYSQLDATABASE="infraexpertdb"
$env:MYSQL_SSL="true"
npm run db:instalar
```

Debe terminar con `✅ 16 tablas: ...`. Puedes repetirlo sin riesgo: no borra nada.

### 1.2 Crear el superadmin

En la misma ventana de PowerShell (las variables siguen puestas):

```powershell
npm run seed
```

Crea `admin@infraexpert.cl` con la contraseña `Admin1234!`.
**Cámbiala apenas entres por primera vez.**

Cierra esa ventana de PowerShell al terminar, para que las variables no queden
apuntando a TiDB.

### 1.3 (Opcional) Traer los datos de la BD actual

Solo si quieres conservar usuarios, plantas, incidencias, etc.

1. Haz backup de la BD actual.
2. Si a la BD actual le falta alguna migración, aplícalas **en orden** sobre ella
   (no sobre TiDB): `2026-12-05_normalizacion.sql`, `2026-12-05_seguridad_otp.sql`,
   `2026-12-06_cotizaciones.sql`, `2026-12-06_solicitudes_cotizacion.sql`.
3. Exporta solo los datos (las tablas ya las creó el paso 1.1):

   ```bash
   mysqldump -h HOST_ACTUAL -u USUARIO -p --no-create-info --complete-insert \
     --skip-triggers --hex-blob infraexpertdb > datos.sql
   ```
4. Impórtalos en TiDB:

   ```bash
   mysql -h gateway01.us-east-1.prod.aws.tidbcloud.com -P 4000 -u xxxxxxxx.root -p \
     --ssl-mode=VERIFY_IDENTITY infraexpertdb < datos.sql
   ```

   Si alguna foto pesa más de 6 MB, TiDB la rechaza con `entry too large`:
   tendrás que reducirla o dejarla fuera.

### 1.4 Actualizar una BD que ya existe

`db:instalar` crea las tablas que faltan, pero **no añade columnas** a tablas
que ya existen. Cada vez que el código trae una migración nueva (por ejemplo
`2026-12-12_resumen_mantenimiento.sql`), pon al día la BD de TiDB **antes o justo
después** de que Render despliegue, o la API responderá 500 (en los logs de
Render: `Unknown column ...`):

```powershell
# mismas variables $env:MYSQL... del paso 1.1
npm run db:migrar
```

Revisa qué falta, aplica solo eso y termina con `✅ ... cambio(s) aplicados` o
`✅ La BD ya estaba al día.` Solo añade tablas, columnas, índices y FK: no
borra datos y se puede repetir sin riesgo.

---

## 2. Correo con Brevo

Ya tienes la cuenta. Solo necesitas, en Brevo → **Configuración → SMTP y API → SMTP**:

- **Login SMTP** → irá en `EMAIL_USER`.
- Una **clave SMTP** → irá en `EMAIL_APP_PASSWORD`. Te recomiendo crear una nueva
  para Render (la antigua quedó en el historial de git).
- Un remitente verificado → `EMAIL_FROM_ADDRESS`.

El puerto será **2525** (ya viene en `render.yaml`): Render gratis bloquea 587.

---

## 3. API en Render

1. Crea una cuenta en <https://render.com> entrando con GitHub y dale acceso al
   repo `plantas-backend`.
2. **New → Blueprint** → elige el repo. Render lee `render.yaml` y te pide las
   variables marcadas como secretas:

   | Variable | Valor |
   |---|---|
   | `MYSQLHOST` | Host de TiDB |
   | `MYSQLUSER` | User de TiDB (con prefijo) |
   | `MYSQLPASSWORD` | Password de TiDB |
   | `CLIENT_URL` | URL del frontend, p. ej. `https://www.infraexpert.cl` |
   | `CORS_ORIGINS` | Dominios del frontend que no estén ya en `config/cors.js`, separados por coma. Si usas `infraexpert.cl` o `www.infraexpert.cl`, puedes dejarlo vacío. |
   | `EMAIL_USER` | Login SMTP de Brevo |
   | `EMAIL_APP_PASSWORD` | Clave SMTP de Brevo |
   | `EMAIL_FROM_ADDRESS` | Remitente verificado |
   | `CONTACT_EMAIL` | Correo que recibe el formulario de contacto |

   El resto (`NODE_ENV`, puerto de TiDB, SSL, `JWT_SECRET` aleatorio, cookie
   cross-site, puerto 2525, etc.) ya viene fijado en `render.yaml`.
3. **Apply**. El primer despliegue tarda unos minutos. Tu API quedará en
   `https://plantas-backend.onrender.com` (o un nombre parecido que te muestre Render).
4. Prueba: abre `https://TU-API.onrender.com/api/health`. Debe responder
   `"status": "healthy"`.

Render vuelve a desplegar solo cada vez que haces push a `main`.

### 3.1 Comprobar la IP (límite de peticiones)

El límite de 100 peticiones cada 15 min se cuenta por IP. Para eso la API debe
ver la IP real del visitante y no la de los proxies de Render (`TRUST_PROXY=3`).

1. Inicia sesión como superadmin en el frontend.
2. En ese mismo navegador abre `https://TU-API.onrender.com/api/config`.
3. Compara `api.ipCliente` con tu IP pública (por ejemplo en <https://ifconfig.me>).
   - Si coinciden: listo.
   - Si sale otra IP: en Render → *Environment* prueba `TRUST_PROXY=2` o `4` hasta
     que coincida. Si no, todos los usuarios compartirían el mismo límite.

---

## 4. Frontend Vite en Vercel

Tu frontend ya vive en Vercel con el dominio `www.infraexpert.cl`. Solo hay que apuntarlo
a la nueva API:

1. Vercel → tu proyecto → **Settings → Environment Variables**.
2. Cambia la variable donde el frontend guarda la URL de la API (en Vite empieza
   por `VITE_`, por ejemplo `VITE_API_URL`) a `https://TU-API.onrender.com/api`
   (o sin `/api`, según cómo la use tu código).
3. **Deployments → Redeploy**: Vite fija las variables al compilar, así que hay
   que volver a desplegar para que tome la nueva URL.

Si fuera un proyecto nuevo: **Add New → Project → importar el repo del
frontend**. Vercel detecta Vite solo (build `npm run build`, carpeta `dist`).
Si usas React Router, agrega un `vercel.json` con
`{ "rewrites": [{ "source": "/(.*)", "destination": "/" }] }` para que las rutas
no den 404 al recargar. En Netlify es igual: variable en *Site configuration →
Environment variables* y un archivo `public/_redirects` con `/* /index.html 200`.

**Sesión entre dominios:** el frontend (`infraexpert.cl`) y la API (`onrender.com`)
están en dominios distintos. La cookie ya se envía con `SameSite=None; Secure`
(`COOKIE_SAMESITE=none`) y el frontend debe hacer las peticiones con
`credentials: "include"` (fetch) o `withCredentials: true` (axios). Safari y
algunos navegadores bloquean estas cookies de terceros; por eso conviene que el
frontend mande también el token en `Authorization: Bearer ...`, que la API ya
acepta. Si más adelante usas tu dominio (`app.infraexpert.cl` y
`api.infraexpert.cl`), las cookies dejan de ser de terceros y desaparece el problema.

---

## 5. Variables de entorno (resumen)

Todas están documentadas en `.env.example`. Las nuevas para este despliegue:

| Variable | Para qué |
|---|---|
| `MYSQL_SSL` | `true` activa TLS hacia la BD validando el certificado (TiDB lo exige). |
| `MYSQL_SSL_CA` | Solo si un proveedor usa CA propia (TiDB no la necesita). |
| `MAX_FOTO_MB` | Tamaño máximo por foto. 5 en TiDB (límite de 6 MB por fila). |
| `COOKIE_SAMESITE` | `none` con frontend en otro dominio; `strict` si comparten dominio. |
| `CORS_ORIGINS` | Orígenes CORS extra, separados por coma. |
| `TRUST_PROXY` | Número de proxies delante de la API (Render: 3, ver 3.1). |

Opcionales de carga (los valores por defecto ya están pensados para Render Free, 512 MB y 0,1 CPU):

| Variable | Por defecto | Para qué |
|---|---|---|
| `RATE_LIMIT_USUARIO` | 1000 | Peticiones por usuario con sesión cada 15 min. |
| `RATE_LIMIT_IP` | 300 | Peticiones sin sesión por IP cada 15 min. |
| `PDF_MAX_SIMULTANEOS` | 2 | PDFs con fotos generándose a la vez; el resto espera o recibe 503. |
| `MYSQL_POOL` | 10 | Conexiones del pool a la BD. |
| `MYSQL_COLA` | 100 | Peticiones que pueden esperar una conexión libre. |
| `MYSQL_TIMEOUT_MS` | 20000 | Tiempo máximo de cada consulta. |

---

## 6. Cosas a tener en cuenta

- **Arranque en frío:** tras 15 min sin uso la API se duerme y la primera
  petición tarda cerca de un minuto. Para evitarlo hay que pasar a un plan pagado
  de Render (desde 7 USD/mes).
- **Espacio:** las fotos se guardan dentro de la BD. Con 5 GiB caben unas miles
  de fotos; si crece, conviene moverlas a un almacenamiento de archivos
  (Cloudflare R2 o S3) y guardar solo la ruta.
- **Memoria (512 MB):** las fotos ya no van dentro del JSON de `/completa` y
  `/completo`: cada foto trae una `url` (`/api/incidencias/:id/fotos/:fotoId`)
  que devuelve la imagen. Los PDFs con fotos se generan de a 2 a la vez.
- **Request Units:** si TiDB agota las 50 M RU del mes, rechaza conexiones hasta
  el mes siguiente. Puedes ver el consumo en el panel de TiDB.
- **Secretos antiguos:** el `.env` viejo quedó en el historial de git. Usa
  claves nuevas en Render (TiDB, Brevo y `JWT_SECRET`, que Render genera solo).
