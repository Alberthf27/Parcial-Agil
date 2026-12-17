-- =======================================================
-- CashFlow Guard - Esquema de Base de Datos (Neon PostgreSQL)
-- =======================================================

DO $schema$
BEGIN
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Tabla de Usuarios y Roles
CREATE TABLE IF NOT EXISTS usuarios (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    nombre_completo VARCHAR(120) NOT NULL,
    rol VARCHAR(20) NOT NULL CHECK (rol IN ('gerente', 'asistente')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
           AND table_name = 'usuarios' AND column_name = 'password') THEN
    ALTER TABLE usuarios RENAME COLUMN password TO password_hash;
END IF;
UPDATE usuarios SET password_hash = crypt(password_hash, gen_salt('bf', 10))
WHERE password_hash !~ '^[$]2[aby][$]';

-- 2. Tabla de Obligaciones / Gastos
CREATE TABLE IF NOT EXISTS obligaciones (
    id SERIAL PRIMARY KEY,
    categoria VARCHAR(30) NOT NULL CHECK (categoria IN ('servicio', 'impuesto', 'proveedores', 'prestamo')),
    descripcion VARCHAR(255) NOT NULL,
    beneficiario VARCHAR(150) NOT NULL,
    monto NUMERIC(12, 2) NOT NULL CHECK (monto > 0),
    fecha_emision DATE NOT NULL,
    fecha_vencimiento DATE NOT NULL,
    cuota_info VARCHAR(50) DEFAULT NULL, -- Para préstamos (ej. "Cuota 3 de 12")
    estado VARCHAR(20) NOT NULL DEFAULT 'pendiente',
    fecha_pago DATE DEFAULT NULL,
    nro_operacion VARCHAR(80) DEFAULT NULL,
    comprobante_url TEXT DEFAULT NULL,
    comprobante_tipo VARCHAR(20) DEFAULT NULL, -- 'imagen' o 'pdf'
    creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Actualizar también instalaciones creadas con el esquema anterior.
ALTER TABLE obligaciones
    ADD COLUMN IF NOT EXISTS detalles JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(detalles) = 'array'),
    ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS tipo_comprobante VARCHAR(50) DEFAULT 'Factura Electrónica',
    ADD COLUMN IF NOT EXISTS ruc_beneficiario VARCHAR(20),
    ADD COLUMN IF NOT EXISTS metodo_pago VARCHAR(50) DEFAULT 'Transferencia Bancaria',
    ADD COLUMN IF NOT EXISTS motivo_anulacion TEXT,
    ADD COLUMN IF NOT EXISTS hora_pago VARCHAR(10),
    ADD COLUMN IF NOT EXISTS creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;

IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'obligaciones'::regclass
               AND conname = 'obligaciones_estado_con_anulacion') THEN
    ALTER TABLE obligaciones DROP CONSTRAINT IF EXISTS obligaciones_estado_check,
        ADD CONSTRAINT obligaciones_estado_con_anulacion CHECK (estado IN ('pendiente','pagado','anulado'));
END IF;

-- Índices para optimizar consultas de dashboard y filtros
CREATE INDEX IF NOT EXISTS idx_obligaciones_fecha_venc ON obligaciones(fecha_vencimiento);
CREATE INDEX IF NOT EXISTS idx_obligaciones_estado ON obligaciones(estado);
CREATE INDEX IF NOT EXISTS idx_obligaciones_categoria ON obligaciones(categoria);
-- Cada pago y su archivo se registran en una sola sentencia.
CREATE TABLE IF NOT EXISTS comprobantes (
    obligacion_id INTEGER PRIMARY KEY REFERENCES obligaciones(id),
    huella CHAR(64) UNIQUE NOT NULL,
    contenido BYTEA NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS pago_operacion_unica
    ON obligaciones (ltrim(nro_operacion, '0')) WHERE estado = 'pagado';
-- Las filas antiguas conservan ambos campos en NULL hasta su identificación.
ALTER TABLE obligaciones
    ADD COLUMN IF NOT EXISTS serie VARCHAR(4),
    ADD COLUMN IF NOT EXISTS numero VARCHAR(8);
ALTER TABLE obligaciones DROP CONSTRAINT IF EXISTS identidad_comprobante_valida;
ALTER TABLE obligaciones ADD CONSTRAINT identidad_comprobante_valida CHECK (
    (serie IS NULL AND numero IS NULL) OR
    (serie IS NOT NULL AND numero IS NOT NULL AND ruc_beneficiario IS NOT NULL
     AND tipo_comprobante IS NOT NULL AND ruc_beneficiario ~ '^(10|15|16|17|20)[0-9]{9}$'
     AND serie ~ '^[A-Z0-9]{4}$' AND numero ~ '^[0-9]{8}$' AND numero <> '00000000')
);
CREATE UNIQUE INDEX IF NOT EXISTS documento_unico
    ON obligaciones (ruc_beneficiario, tipo_comprobante, serie, numero)
    WHERE estado <> 'anulado' AND serie IS NOT NULL;
DROP INDEX IF EXISTS compromiso_sin_numero_unico;
CREATE UNIQUE INDEX IF NOT EXISTS compromiso_sin_numero_unico
    ON obligaciones (ruc_beneficiario, LOWER(TRIM(descripcion)), monto, fecha_vencimiento)
    WHERE estado <> 'anulado' AND serie IS NULL;
DROP INDEX IF EXISTS compromiso_unico;

-- 3. Catálogo de Proveedores (sin credenciales de pasarela)
CREATE TABLE IF NOT EXISTS proveedores (
    id SERIAL PRIMARY KEY,
    ruc VARCHAR(11) NOT NULL,
    razon_social VARCHAR(150) NOT NULL,
    nombre_comercial VARCHAR(150) DEFAULT NULL,
    correo VARCHAR(120) DEFAULT NULL,
    telefono VARCHAR(30) DEFAULT NULL,
    banco VARCHAR(80) DEFAULT NULL,
    numero_cuenta VARCHAR(40) DEFAULT NULL,
    cci VARCHAR(20) DEFAULT NULL,
    codigo_pago_referencia VARCHAR(60) DEFAULT NULL,
    metodos_pago JSONB NOT NULL DEFAULT '[]'::jsonb,
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE proveedores
    ADD COLUMN IF NOT EXISTS metodos_pago JSONB NOT NULL DEFAULT '[]'::jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS proveedores_ruc_activo_unico
    ON proveedores (ruc) WHERE activo = TRUE;

-- Columnas de vinculación con proveedor, programación recurrente y confirmación de pasarela
ALTER TABLE obligaciones
    ADD COLUMN IF NOT EXISTS proveedor_id INTEGER REFERENCES proveedores(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS tipo_programacion VARCHAR(20) NOT NULL DEFAULT 'unico',
    ADD COLUMN IF NOT EXISTS recurrencia_id VARCHAR(40) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS confirmacion_pasarela JSONB DEFAULT NULL;
IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'obligaciones'::regclass
               AND conname = 'obligaciones_tipo_programacion_check') THEN
    ALTER TABLE obligaciones
        ADD CONSTRAINT obligaciones_tipo_programacion_check CHECK (tipo_programacion IN ('unico', 'recurrente'));
END IF;
CREATE INDEX IF NOT EXISTS idx_obligaciones_proveedor ON obligaciones(proveedor_id);
CREATE INDEX IF NOT EXISTS idx_obligaciones_recurrencia ON obligaciones(recurrencia_id);

CREATE TABLE IF NOT EXISTS preferencias (
    clave TEXT PRIMARY KEY,
    valor JSONB NOT NULL
);
CREATE TABLE IF NOT EXISTS auditoria (
    id SERIAL PRIMARY KEY,
    usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    usuario_nombre VARCHAR(120) NOT NULL DEFAULT 'Sistema',
    rol VARCHAR(20) NOT NULL DEFAULT 'sistema',
    accion VARCHAR(80) NOT NULL,
    detalle TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_auditoria_fecha ON auditoria(created_at DESC);
CREATE TABLE IF NOT EXISTS salidas_bancarias (
    id SERIAL PRIMARY KEY,
    hash_evento CHAR(64) UNIQUE NOT NULL,
    origen VARCHAR(40) NOT NULL,
    banco_origen VARCHAR(60) DEFAULT NULL,
    monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
    moneda VARCHAR(10) NOT NULL DEFAULT 'PEN',
    comercio_destino VARCHAR(180) DEFAULT NULL,
    tarjeta_ult4 VARCHAR(4) DEFAULT NULL,
    nro_operacion VARCHAR(80) DEFAULT NULL,
    fecha_hora_evento VARCHAR(30) DEFAULT NULL,
    texto_crudo TEXT DEFAULT NULL,
    payload_json JSONB NOT NULL,
    estado VARCHAR(30) NOT NULL DEFAULT 'pendiente_vinculacion'
        CHECK (estado IN ('conciliada','pendiente_vinculacion','descartada')),
    obligacion_id INTEGER REFERENCES obligaciones(id) ON DELETE SET NULL,
    motivo_estado TEXT DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_salidas_estado_fecha ON salidas_bancarias(estado,created_at DESC);
ALTER TABLE obligaciones ADD COLUMN IF NOT EXISTS espera_pago JSONB;
CREATE INDEX IF NOT EXISTS idx_obligaciones_espera ON obligaciones(id)
    WHERE espera_pago IS NOT NULL AND estado='pendiente';
CREATE UNIQUE INDEX IF NOT EXISTS idx_salidas_obligacion ON salidas_bancarias(obligacion_id)
    WHERE estado='conciliada';
END;
$schema$;
