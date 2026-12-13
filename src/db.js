const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

// Pool de conexión para Neon PostgreSQL
let pool = null;
let usePostgres = false;

// Ruta de persistencia local (sin DATABASE_URL)
const localDbPath = process.env.LOCAL_DB_PATH || path.join(__dirname, '..', 'data', 'local_db.json');

// Utilidad para fechas relativas
function addDays(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return new Date(d.getTime() - 5 * 3600000).toISOString().slice(0,10);
}

// Inicializar la conexión a la base de datos (PostgreSQL Neon o Fallback Local)
async function initDatabase() {
    const connectionString = process.env.DATABASE_URL;

    if (!connectionString?.trim()) {
        initLocalDb();
        return;
    }

    // No cambiar silenciosamente de almacenamiento cuando se configura PostgreSQL.
    const schema = fs.readFileSync(path.join(__dirname, '../docs/DATABASE_SCHEMA.sql'), 'utf8');
    const statements = [
        [schema],
        [`INSERT INTO usuarios (username, password_hash, nombre_completo, rol)
          SELECT rol, crypt(clave, gen_salt('bf', 10)), nombre, rol
          FROM (VALUES ('gerente', $1::text, 'Carlos Mendoza'),
                       ('asistente', $2::text, 'Ana Morales')) AS demo(rol, clave, nombre)
          WHERE NOT EXISTS (SELECT FROM usuarios)`, ['gerente123', 'asistente123']],
        [`INSERT INTO obligaciones (categoria, tipo_comprobante, descripcion, beneficiario,
             ruc_beneficiario, monto, fecha_emision, fecha_vencimiento, cuota_info, estado,
             fecha_pago, nro_operacion, comprobante_url, comprobante_tipo, motivo_anulacion, creado_por)
          SELECT categoria, tipo_comprobante, descripcion, beneficiario, ruc_beneficiario,
             monto, fecha_emision, fecha_vencimiento, cuota_info, estado, fecha_pago,
             nro_operacion, comprobante_url, comprobante_tipo, motivo_anulacion,
             (SELECT id FROM usuarios WHERE username = 'asistente')
          FROM json_populate_recordset(NULL::obligaciones, $1::json)
          WHERE NOT EXISTS (SELECT FROM obligaciones)`, [JSON.stringify(getSampleObligaciones())]]
    ];

    if (process.env.DB_AUTO_MIGRATE === 'false') {
        statements.splice(0, statements.length, [`SELECT id, password_hash FROM usuarios LIMIT 0`],
            ['SELECT id FROM obligaciones LIMIT 0']);
    }

    if (process.env.NEON_HTTP === 'true') {
        if (process.env.NODE_USE_ENV_PROXY === '1') require('node:http').setGlobalProxyFromEnv?.();
        const { neon } = require('@neondatabase/serverless');
        const sql = neon(connectionString, { fullResults: true });
        await sql.transaction(statements.map(([text, params]) => sql.query(text, params)));
        pool = { query: (text, params) => sql.query(text, params) };
    } else {
        pool = new Pool({ connectionString });
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            for (const [text, params] of statements) await client.query(text, params);
            await client.query('COMMIT');
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }
    usePostgres = true;
}

function getSampleObligaciones() {
    return [
        {
            categoria: 'servicio',
            tipo_comprobante: 'Recibo Servicios Públicos',
            descripcion: 'Recibo de Energía Eléctrica - Sede Central',
            beneficiario: 'Luz del Sur S.A.A.',
            ruc_beneficiario: '20331898971',
            monto: 850.50,
            fecha_emision: addDays(-20),
            fecha_vencimiento: addDays(2),
            cuota_info: null,
            estado: 'pendiente',
            fecha_pago: null,
            nro_operacion: null,
            comprobante_url: null,
            comprobante_tipo: null,
            motivo_anulacion: null
        },
        {
            categoria: 'impuesto',
            tipo_comprobante: 'Declaración Jurada PDT',
            descripcion: 'Declaración y Pago IGV - Periodo Tributario',
            beneficiario: 'SUNAT',
            ruc_beneficiario: '20131312955',
            monto: 2450.00,
            fecha_emision: addDays(-25),
            fecha_vencimiento: addDays(-1),
            cuota_info: null,
            estado: 'pendiente',
            fecha_pago: null,
            nro_operacion: null,
            comprobante_url: null,
            comprobante_tipo: null,
            motivo_anulacion: null
        },
        {
            categoria: 'prestamo',
            tipo_comprobante: 'Cronograma Bancario',
            descripcion: 'Amortización Préstamo Capital de Trabajo',
            beneficiario: 'Banco de Crédito del Perú (BCP)',
            ruc_beneficiario: '20100047218',
            monto: 3200.00,
            fecha_emision: addDays(-30),
            fecha_vencimiento: addDays(3),
            cuota_info: 'Cuota 08/24',
            estado: 'pendiente',
            fecha_pago: null,
            nro_operacion: null,
            comprobante_url: null,
            comprobante_tipo: null,
            motivo_anulacion: null
        },
        {
            categoria: 'proveedores',
            tipo_comprobante: 'Factura Electrónica',
            descripcion: 'Suministros Operativos de Limpieza y Mantenimiento',
            beneficiario: 'Distribuidora Industrial Lima S.A.C.',
            ruc_beneficiario: '20502391044',
            monto: 1120.00,
            fecha_emision: addDays(-15),
            fecha_vencimiento: addDays(12),
            cuota_info: null,
            estado: 'pendiente',
            fecha_pago: null,
            nro_operacion: null,
            comprobante_url: null,
            comprobante_tipo: null,
            motivo_anulacion: null
        },
        {
            categoria: 'servicio',
            tipo_comprobante: 'Recibo Servicios Públicos',
            descripcion: 'Servicio de Internet Fibra Dedicada 500Mbps',
            beneficiario: 'Telefónica del Perú S.A.A.',
            ruc_beneficiario: '20100017491',
            monto: 420.00,
            fecha_emision: addDays(-40),
            fecha_vencimiento: addDays(-5),
            cuota_info: null,
            estado: 'pagado',
            fecha_pago: addDays(-6),
            nro_operacion: 'OP-7782193',
            comprobante_url: '/uploads/sample_voucher_bcp.svg',
            comprobante_tipo: 'image/svg+xml',
            motivo_anulacion: null
        }
    ];
}

// ----------------- MOTOR LOCAL (FALLBACK EN ARCHIVO JSON) -----------------

function readLocalDb() {
    try {
        if (!fs.existsSync(localDbPath)) {
            const dataDir = path.dirname(localDbPath);
            if (!fs.existsSync(dataDir)) {
                fs.mkdirSync(dataDir, { recursive: true });
            }
            const initial = { usuarios: [], obligaciones: [] };
            fs.writeFileSync(localDbPath, JSON.stringify(initial, null, 2), 'utf8');
            return initial;
        }
        const raw = fs.readFileSync(localDbPath, 'utf8');
        return JSON.parse(raw);
    } catch (e) {
        console.error('Error leyendo base local:', e);
        throw e;
    }
}

function writeLocalDb(data) {
    try {
        fs.writeFileSync(localDbPath, JSON.stringify(data, null, 2), 'utf8');
    } catch (e) {
        throw e;
    }
}

function initLocalDb() {
    const db = readLocalDb();
    let changed = false;

    if (!db.usuarios || db.usuarios.length === 0) {
        db.usuarios = [
            { id: 1, username: 'gerente', password_hash: 'gerente123', nombre_completo: 'Carlos Mendoza', rol: 'gerente' },
            { id: 2, username: 'asistente', password_hash: 'asistente123', nombre_completo: 'Ana Morales', rol: 'asistente' }
        ];
        changed = true;
    }

    if (!db.obligaciones || db.obligaciones.length === 0) {
        const seed = getSampleObligaciones();
        db.obligaciones = seed.map((item, idx) => ({
            id: idx + 1,
            ...item,
            created_at: new Date().toISOString()
        }));
        changed = true;
    }

    if (changed) {
        writeLocalDb(db);
        console.log('🌱 Base de datos local inicializada con datos semilla.');
    }
}

// Wrapper unificado para queries
async function query(sqlText, params = []) {
    if (usePostgres && pool) {
        return await pool.query(sqlText, params);
    }

    // Modo local emulado
    return executeLocalQuery(sqlText, params);
}

function executeLocalQuery(sqlText, params = []) {
    const db = readLocalDb();
    const text = sqlText.trim().toLowerCase();

    // 1. SELECT usuarios por username
    if (text.includes('from usuarios') && text.includes('username =')) {
        const username = params[0];
        const user = db.usuarios.find(u => u.username.toLowerCase() === (username || '').toLowerCase());
        const valid = user && (user.password_hash ?? user.password) === params[1];
        return { rows: valid ? [user] : [] };
    }

    if (text.includes('from obligaciones')) {
        return {rows: text.includes('where id =') ?
            db.obligaciones.filter(o => o.id === Number(params[0])) : db.obligaciones};
    }
    throw new Error('Consulta local no admitida');
}

function conflicto(constraint) {
    throw Object.assign(new Error('Registro duplicado'), {code:'23505', constraint});
}

function verificarDuplicado(items, fila) {
    for (const o of items) {
        if (o.id === fila.id || o.estado === 'anulado' || o.ruc_beneficiario !== fila.ruc_beneficiario) continue;
        if (fila.serie && fila.tipo_comprobante === o.tipo_comprobante &&
            fila.serie === o.serie && fila.numero === o.numero) conflicto('documento_unico');
        if (!fila.serie && !o.serie && Number(o.monto) === fila.monto &&
            o.fecha_vencimiento === fila.fecha_vencimiento) conflicto('compromiso_sin_numero_unico');
    }
}

async function nombresProveedor(ruc, id) {
    if (usePostgres) {
        const result = await query(`SELECT DISTINCT beneficiario FROM obligaciones
            WHERE ruc_beneficiario=$1 AND id<>$2 AND estado<>'anulado' ORDER BY beneficiario`, [ruc,id]);
        return result.rows.map(o => o.beneficiario);
    }
    return readLocalDb().obligaciones.filter(o => o.ruc_beneficiario === ruc &&
        o.id !== id && o.estado !== 'anulado').map(o => o.beneficiario);
}

async function crear(filas, usuario) {
    if (usePostgres) {
        const result = await query(`INSERT INTO obligaciones
            (categoria,tipo_comprobante,descripcion,beneficiario,ruc_beneficiario,monto,
             fecha_emision,fecha_vencimiento,cuota_info,serie,numero,detalles,creado_por)
            SELECT categoria,tipo_comprobante,descripcion,beneficiario,ruc_beneficiario,monto,
                   fecha_emision,fecha_vencimiento,cuota_info,serie,numero,detalles,$2
            FROM json_populate_recordset(NULL::obligaciones, $1::json) RETURNING *`,
            [JSON.stringify(filas), usuario]);
        return result.rows;
    }
    const db = readLocalDb();
    let id = Math.max(0,...db.obligaciones.map(o => o.id));
    const nuevas = filas.map(fila => {
        verificarDuplicado(db.obligaciones, fila);
        const registro = {...fila, id:++id, estado:'pendiente', creado_por:usuario, created_at:new Date().toISOString()};
        db.obligaciones.push(registro);
        return registro;
    });
    writeLocalDb(db);
    return nuevas;
}

// La condición se comprueba al escribir, incluso si otra sesión ya leyó el mismo registro.
async function actualizar(id, cambios, archivo, revision) {
    if (usePostgres) {
        // Solo se reciben claves construidas por el controlador.
        const campos = Object.keys(cambios).map((clave,i) => clave+' = $'+(i+2));
        const params = [id, ...Object.entries(cambios).map(([k,v]) => k==='detalles' ? JSON.stringify(v) : v)];
        const condicion = revision === undefined ? '' : ' AND revision=$'+params.push(revision);
        let sql = `UPDATE obligaciones SET ${campos.join(', ')}, updated_at=CURRENT_TIMESTAMP, revision=revision+1
                   WHERE id=$1 AND estado='pendiente'${condicion} RETURNING *`;
        if (archivo) {
            const h = params.push(archivo.huella);
            const b = params.push(archivo.base64);
            sql = `WITH pago AS (${sql}), adjunto AS (
                INSERT INTO comprobantes (obligacion_id,huella,contenido)
                SELECT id,$${h},decode($${b},'base64') FROM pago
            ) SELECT * FROM pago`;
        }
        return (await query(sql,params)).rows[0];
    }
    const db = readLocalDb();
    const item = db.obligaciones.find(o => o.id === id && o.estado === 'pendiente');
    if (!item || (revision !== undefined && revision !== (item.revision ?? 0))) return;
    if (item.mpIntento && !Object.hasOwn(cambios,'mpIntento')) return;
    if (archivo) {
        if (db.obligaciones.some(o => o.estado === 'pagado' &&
            String(o.nro_operacion).replace(/^0+/, '') === String(cambios.nro_operacion).replace(/^0+/, ''))) conflicto('pago_operacion_unica');
        db.comprobantes ??= {};
        if (Object.values(db.comprobantes).some(c => c.huella === archivo.huella)) conflicto('comprobantes_huella_key');
        db.comprobantes[id] = archivo;
    } else if (!cambios.estado) verificarDuplicado(db.obligaciones, {...item,...cambios});
    Object.assign(item, cambios, {revision:(item.revision ?? 0)+1,updated_at:new Date().toISOString()});
    writeLocalDb(db);
    return item;
}

async function comprobante(id) {
    if (usePostgres) return (await query(`SELECT encode(c.contenido,'base64') AS base64, o.comprobante_tipo AS tipo
        FROM comprobantes c JOIN obligaciones o ON o.id=c.obligacion_id WHERE o.id=$1`,[id])).rows[0];
    return readLocalDb().comprobantes?.[id];
}

// Configuración y marcas de entrega compartidas entre las instancias de PostgreSQL.
const rutaPreferencias = localDbPath + '.prefs';
function preferenciasLocales() {
    return fs.existsSync(rutaPreferencias) ? JSON.parse(fs.readFileSync(rutaPreferencias,'utf8')) : {};
}

async function guardar(clave, valor, soloNuevo = false) {
    if (usePostgres) {
        const conflicto = soloNuevo ? 'NOTHING' : 'UPDATE SET valor=EXCLUDED.valor';
        const result = valor === null
            ? await query('DELETE FROM preferencias WHERE clave=$1 RETURNING clave',[clave])
            : await query(`INSERT INTO preferencias VALUES ($1,$2::json)
                ON CONFLICT (clave) DO ${conflicto} RETURNING clave`,[clave, JSON.stringify(valor)]);
        return result.rows.length > 0;
    }
    const preferencias = preferenciasLocales();
    if (soloNuevo && Object.hasOwn(preferencias,clave)) return false;
    if (valor === null) delete preferencias[clave];
    else preferencias[clave] = valor;
    fs.writeFileSync(rutaPreferencias,JSON.stringify(preferencias),{mode:0o600});
    return true;
}

async function preferencias(prefijo) {
    if (usePostgres) {
        const result = await query('SELECT clave,valor FROM preferencias WHERE starts_with(clave,$1)',[prefijo]);
        return Object.fromEntries(result.rows.map(o => [o.clave,o.valor]));
    }
    return Object.fromEntries(Object.entries(preferenciasLocales()).filter(([k]) => k.startsWith(prefijo)));
}

module.exports = {guardar, preferencias, cerrar: () => pool?.end?.(), initDatabase, query, nombresProveedor, crear, actualizar, comprobante, isPostgres: () => usePostgres};
