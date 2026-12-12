-- ==========================================
-- SCHEMA: infraexpert_db
-- Ejecutar con: mysql -u root -p < backend/db/schema.sql
-- ==========================================

CREATE DATABASE IF NOT EXISTS infraexpert_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE infraexpert_db;

-- ==========================================
-- TABLA: users
-- ==========================================
CREATE TABLE IF NOT EXISTS users (
  id                        INT AUTO_INCREMENT PRIMARY KEY,
  nombre                    VARCHAR(255) NOT NULL,
  email                     VARCHAR(255) NOT NULL UNIQUE,
  password_hash             VARCHAR(255) NOT NULL,
  rol                       ENUM('superadmin','admin','tecnico','cliente') NOT NULL DEFAULT 'cliente',
  isVerified                BOOLEAN NOT NULL DEFAULT FALSE,
  verificationToken         VARCHAR(64) NULL,      -- SHA-256 (hex) del código OTP, nunca en claro
  verificationTokenExpiresAt DATETIME NULL,
  verificationAttempts      INT NOT NULL DEFAULT 0, -- intentos fallidos del código actual
  resetToken                VARCHAR(255) NULL,     -- SHA-256 (hex) del token del link de reset
  resetTokenExpiresAt       DATETIME NULL,
  passwordChangedAt         DATETIME NULL,         -- invalida JWT emitidos antes
  lastLogin                 DATETIME NULL,
  createdAt                 DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt                 DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- TABLA: plants
-- ==========================================
CREATE TABLE IF NOT EXISTS plants (
  id        INT AUTO_INCREMENT PRIMARY KEY,
  nombre    VARCHAR(255) NOT NULL,
  ubicacion VARCHAR(500) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- TABLA: usuario_plantas (muchos-a-muchos)
-- ==========================================
CREATE TABLE IF NOT EXISTS usuario_plantas (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id   INT NOT NULL,
  planta_id    INT NOT NULL,
  -- El tipo (tecnico/cliente) se deriva de users.rol: no se duplica aquí
  UNIQUE KEY uq_usuario_planta (usuario_id, planta_id),
  FOREIGN KEY (usuario_id) REFERENCES users(id)   ON DELETE CASCADE,
  FOREIGN KEY (planta_id)  REFERENCES plants(id)  ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- TABLA: incidencias
-- ==========================================
CREATE TABLE IF NOT EXISTS incidencias (
  id                  INT AUTO_INCREMENT PRIMARY KEY,
  plantId             INT NOT NULL,
  userId              INT NOT NULL,
  titulo              VARCHAR(500) NOT NULL,
  descripcion         TEXT,
  estado              ENUM('pendiente','en_progreso','resuelto') NOT NULL DEFAULT 'pendiente',
  fechaReporte        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fechaResolucion     DATETIME NULL,
  resumenTrabajo      TEXT NULL,
  tecnico_completo_id INT NULL,
  tecnicoAsignadoId   INT NULL,  -- técnico que debe hacer el trabajo (lo asigna un admin)
  INDEX idx_incidencias_planta_estado_fecha (plantId, estado, fechaReporte),
  INDEX idx_incidencias_tecnico_asignado (tecnicoAsignadoId),
  FOREIGN KEY (plantId) REFERENCES plants(id) ON DELETE CASCADE,
  FOREIGN KEY (userId)  REFERENCES users(id)  ON DELETE RESTRICT,
  FOREIGN KEY (tecnico_completo_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_incidencias_tecnico_asignado FOREIGN KEY (tecnicoAsignadoId) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- TABLA: incidencia_fotos
-- ==========================================
CREATE TABLE IF NOT EXISTS incidencia_fotos (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  incidencia_id INT NOT NULL,
  tipo          ENUM('antes','despues') NOT NULL,
  ruta_archivo  VARCHAR(1000) NULL,
  descripcion   VARCHAR(500) NULL DEFAULT '',
  datos_imagen  LONGBLOB NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (incidencia_id) REFERENCES incidencias(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- TABLA: incidencia_materiales
-- ==========================================
CREATE TABLE IF NOT EXISTS incidencia_materiales (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  incidencia_id   INT NOT NULL,
  material_nombre VARCHAR(500) NOT NULL,
  cantidad        DECIMAL(10,2) NOT NULL,
  unidad          VARCHAR(100) NOT NULL,
  costo           DECIMAL(10,2) NOT NULL DEFAULT 0,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (incidencia_id) REFERENCES incidencias(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- TABLA: mantenimientos
-- ==========================================
CREATE TABLE IF NOT EXISTS mantenimientos (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  plantId         INT NOT NULL,
  userId          INT NOT NULL,
  tipo            ENUM('preventivo','correctivo') NOT NULL DEFAULT 'preventivo',
  descripcion     TEXT,
  fechaProgramada DATETIME NOT NULL,
  fechaRealizada  DATETIME NULL,
  estado          ENUM('pendiente','en_progreso','completado') NOT NULL DEFAULT 'pendiente',
  resumenTrabajo  TEXT NULL,   -- lo que se hizo, se guarda al completarlo (igual que en incidencias)
  tecnicoAsignadoId INT NULL,  -- técnico que debe hacer el trabajo (lo asigna un admin)
  INDEX idx_mantenimientos_estado_fecha (estado, fechaProgramada),
  INDEX idx_mantenimientos_tecnico_asignado (tecnicoAsignadoId),
  FOREIGN KEY (plantId) REFERENCES plants(id) ON DELETE CASCADE,
  FOREIGN KEY (userId)  REFERENCES users(id)  ON DELETE RESTRICT,
  CONSTRAINT fk_mantenimientos_tecnico_asignado FOREIGN KEY (tecnicoAsignadoId) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- TABLA: mantenimiento_checklist
-- ==========================================
CREATE TABLE IF NOT EXISTS mantenimiento_checklist (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  mantenimientoId  INT NOT NULL,
  item             VARCHAR(500) NOT NULL,
  completado       BOOLEAN NOT NULL DEFAULT FALSE,
  observaciones    TEXT NULL,
  FOREIGN KEY (mantenimientoId) REFERENCES mantenimientos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- TABLA: mantenimiento_fotos
-- ==========================================
CREATE TABLE IF NOT EXISTS mantenimiento_fotos (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  mantenimiento_id INT NOT NULL,
  tipo             ENUM('antes','despues') NOT NULL,
  ruta_archivo     VARCHAR(1000) NULL,
  descripcion      VARCHAR(500) NULL DEFAULT '',
  datos_imagen     LONGBLOB NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (mantenimiento_id) REFERENCES mantenimientos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- TABLA: mantenimiento_materiales
-- ==========================================
CREATE TABLE IF NOT EXISTS mantenimiento_materiales (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  mantenimiento_id INT NOT NULL,
  material_nombre  VARCHAR(500) NOT NULL,
  cantidad         DECIMAL(10,2) NOT NULL,
  unidad           VARCHAR(100) NOT NULL,
  costo            DECIMAL(10,2) NOT NULL DEFAULT 0,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (mantenimiento_id) REFERENCES mantenimientos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- TABLA: plant_data
-- ==========================================
CREATE TABLE IF NOT EXISTS plant_data (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  plantId    INT NOT NULL,
  nivelLocal DECIMAL(10,2) NULL,
  presion    DECIMAL(10,2) NULL,
  turbidez   DECIMAL(10,2) NULL,
  cloro      DECIMAL(10,2) NULL,
  energia    DECIMAL(10,2) NULL,
  timestamp  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  createdAt  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_plant_data_planta_timestamp (plantId, timestamp),
  FOREIGN KEY (plantId) REFERENCES plants(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- TABLA: reportes
-- ==========================================
CREATE TABLE IF NOT EXISTS reportes (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  plantId     INT NOT NULL,
  generadoPor INT NOT NULL,
  fecha       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  tipo        ENUM('general','incidencias','mantenimiento','rendimiento','calidad') NOT NULL DEFAULT 'general',
  periodo     ENUM('diario','semanal','mensual','trimestral','anual') NOT NULL DEFAULT 'mensual',
  titulo      VARCHAR(500) NOT NULL DEFAULT '',
  descripcion TEXT NULL,
  rutaArchivo VARCHAR(1000) NULL,
  createdAt   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (plantId)     REFERENCES plants(id) ON DELETE CASCADE,
  FOREIGN KEY (generadoPor) REFERENCES users(id)  ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- COTIZACIONES (2026-12-06)
-- Un admin cotiza trabajos a un cliente (con cuenta o solo nombre + email).
-- Al aprobarse se crea una incidencia o un mantenimiento pendiente.
-- Montos en pesos chilenos enteros; neto + IVA (tasa guardada) = total.
-- ==========================================
CREATE TABLE IF NOT EXISTS cotizacion_numeracion (
  anio   INT PRIMARY KEY,
  ultimo INT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cotizaciones (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  numero            VARCHAR(20) NOT NULL UNIQUE,
  plantId           INT NOT NULL,
  clienteId         INT NULL,
  clienteNombre     VARCHAR(255) NOT NULL,
  clienteEmail      VARCHAR(255) NOT NULL,
  creadoPor         INT NOT NULL,
  titulo            VARCHAR(500) NOT NULL,
  descripcion       TEXT NULL,
  condiciones       TEXT NULL,
  destino           ENUM('incidencia','mantenimiento') NOT NULL DEFAULT 'incidencia',
  tipoMantenimiento ENUM('preventivo','correctivo') NULL,
  estado            ENUM('borrador','enviada','aprobada','rechazada','vencida') NOT NULL DEFAULT 'borrador',
  validezDias       INT NOT NULL DEFAULT 15,
  fechaEnvio        DATETIME NULL,
  fechaVencimiento  DATETIME NULL,
  tasaIva           DECIMAL(5,2) NOT NULL DEFAULT 19.00,
  neto              BIGINT NOT NULL DEFAULT 0,
  iva               BIGINT NOT NULL DEFAULT 0,
  total             BIGINT NOT NULL DEFAULT 0,
  tokenHash         CHAR(64) NULL UNIQUE,
  fechaRespuesta    DATETIME NULL,
  respondidoPor     INT NULL,
  respuestaVia      ENUM('app','link') NULL,
  respuestaIp       VARCHAR(45) NULL,
  motivoRechazo     TEXT NULL,
  incidenciaId      INT NULL,
  mantenimientoId   INT NULL,
  createdAt         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_cotizaciones_planta_estado (plantId, estado),
  INDEX idx_cotizaciones_cliente (clienteId),
  INDEX idx_cotizaciones_email (clienteEmail),
  FOREIGN KEY (plantId)         REFERENCES plants(id)         ON DELETE CASCADE,
  FOREIGN KEY (clienteId)       REFERENCES users(id)          ON DELETE SET NULL,
  FOREIGN KEY (creadoPor)       REFERENCES users(id)          ON DELETE RESTRICT,
  FOREIGN KEY (respondidoPor)   REFERENCES users(id)          ON DELETE SET NULL,
  FOREIGN KEY (incidenciaId)    REFERENCES incidencias(id)    ON DELETE SET NULL,
  FOREIGN KEY (mantenimientoId) REFERENCES mantenimientos(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cotizacion_items (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  cotizacion_id   INT NOT NULL,
  orden           INT NOT NULL DEFAULT 0,
  descripcion     VARCHAR(500) NOT NULL,
  cantidad        DECIMAL(10,2) NOT NULL,
  unidad          VARCHAR(100) NOT NULL,
  precio_unitario BIGINT NOT NULL,
  subtotal        BIGINT NOT NULL,
  FOREIGN KEY (cotizacion_id) REFERENCES cotizaciones(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- SOLICITUDES DE COTIZACIÓN (2026-12-06)
-- El cliente pide una cotización (planta + descripción); los admin de la planta
-- la reciben por correo y la convierten en cotización con precios o la descartan.
-- ==========================================
CREATE TABLE IF NOT EXISTS solicitudes_cotizacion (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  plantId       INT NOT NULL,
  clienteId     INT NOT NULL,
  titulo        VARCHAR(500) NOT NULL,
  descripcion   TEXT NOT NULL,
  estado        ENUM('pendiente','cotizada','descartada') NOT NULL DEFAULT 'pendiente',
  cotizacionId  INT NULL,
  motivoDescarte TEXT NULL,
  atendidaPor   INT NULL,
  fechaAtencion DATETIME NULL,
  createdAt     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_solicitudes_planta_estado (plantId, estado),
  INDEX idx_solicitudes_cliente (clienteId),
  FOREIGN KEY (plantId)      REFERENCES plants(id)       ON DELETE CASCADE,
  FOREIGN KEY (clienteId)    REFERENCES users(id)        ON DELETE CASCADE,
  FOREIGN KEY (cotizacionId) REFERENCES cotizaciones(id) ON DELETE SET NULL,
  FOREIGN KEY (atendidaPor)  REFERENCES users(id)        ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- DISPOSITIVOS PUSH (2026-12-07)
-- Token de Expo Push de cada teléfono con la app móvil. Un token pertenece a
-- un solo usuario: si otro inicia sesión en ese teléfono, el token pasa a él.
-- ==========================================
CREATE TABLE IF NOT EXISTS dispositivos_push (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id INT NOT NULL,
  token      VARCHAR(255) NOT NULL,
  plataforma ENUM('ios','android') NULL,
  createdAt  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_dispositivos_push_token (token),
  INDEX idx_dispositivos_push_usuario (usuario_id),
  FOREIGN KEY (usuario_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- PETICIONES IDEMPOTENTES (2026-12-07)
-- La app móvil reintenta los POST que quedaron en cola sin conexión con la
-- misma cabecera Idempotency-Key: si el servidor ya los procesó, responde lo
-- mismo que la primera vez en vez de crear un duplicado. Se guardan 24 horas.
-- ==========================================
CREATE TABLE IF NOT EXISTS peticiones_idempotentes (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id   INT NOT NULL,
  clave        VARCHAR(255) NOT NULL,
  ruta         VARCHAR(500) NOT NULL,             -- método + URL de la petición original
  estado       ENUM('en_proceso','completada') NOT NULL DEFAULT 'en_proceso',
  codigo       SMALLINT NULL,                     -- código HTTP de la respuesta guardada
  respuesta    MEDIUMTEXT NULL,                   -- cuerpo JSON de la respuesta guardada
  createdAt    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_idempotencia_usuario_clave (usuario_id, clave),
  INDEX idx_idempotencia_fecha (createdAt),
  FOREIGN KEY (usuario_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- SUPERADMIN: ejecuta luego el seed
-- cd backend && node db/seed.js
-- ==========================================
