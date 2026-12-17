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
        ...(process.env.DB_SEED_SAMPLES === 'false' ? [] : [[`INSERT INTO obligaciones (categoria, tipo_comprobante, descripcion, beneficiario,
             ruc_beneficiario, monto, fecha_emision, fecha_vencimiento, cuota_info, estado,
             fecha_pago, nro_operacion, comprobante_url, comprobante_tipo, motivo_anulacion, creado_por)
          SELECT categoria, tipo_comprobante, descripcion, beneficiario, ruc_beneficiario,
             monto, fecha_emision, fecha_vencimiento, cuota_info, estado, fecha_pago,
             nro_operacion, comprobante_url, comprobante_tipo, motivo_anulacion,
             (SELECT id FROM usuarios WHERE username = 'asistente')
          FROM json_populate_recordset(NULL::obligaciones, $1::json)
          WHERE NOT EXISTS (SELECT FROM obligaciones)`, [JSON.stringify(getSampleObligaciones())]]])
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
            const initial = { usuarios: [], obligaciones: [], proveedores: [] };
            fs.writeFileSync(localDbPath, JSON.stringify(initial, null, 2), 'utf8');
            return initial;
        }
        const raw = fs.readFileSync(localDbPath, 'utf8');
        const parsed = JSON.parse(raw);
        parsed.proveedores ??= [];
        return parsed;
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
    if (!db.salidas_bancarias) { db.salidas_bancarias = []; changed = true; }

    if (!db.usuarios || db.usuarios.length === 0) {
        db.usuarios = [
            { id: 1, username: 'gerente', password_hash: 'gerente123', nombre_completo: 'Carlos Mendoza', rol: 'gerente' },
            { id: 2, username: 'asistente', password_hash: 'asistente123', nombre_completo: 'Ana Morales', rol: 'asistente' }
        ];
        changed = true;
    }

    if (!Array.isArray(db.proveedores)) {
        db.proveedores = [];
        changed = true;
    }

    if (process.env.DB_SEED_SAMPLES !== 'false' && (!db.obligaciones || db.obligaciones.length === 0)) {
        const seed = getSampleObligaciones();
        db.obligaciones = seed.map((item, idx) => ({
            id: idx + 1,
            proveedor_id: null,
            tipo_programacion: 'unico',
            recurrencia_id: null,
            confirmacion_pasarela: null,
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

    if (text.includes('from proveedores')) {
        return {rows: text.includes('where id =') ?
            (db.proveedores || []).filter(p => p.id === Number(params[0])) : (db.proveedores || [])};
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
            o.fecha_vencimiento === fila.fecha_vencimiento &&
            String(o.descripcion || '').trim().toLowerCase() === String(fila.descripcion || '').trim().toLowerCase()) {
            conflicto('compromiso_sin_numero_unico');
        }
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

// ----------------- CATÁLOGO DE PROVEEDORES (POSTGRES + FALLBACK LOCAL) -----------------

async function listarProveedores({ soloActivos = false, q = '' } = {}) {
    const filtro = String(q || '').trim().toLowerCase();
    if (usePostgres) {
        const conds = [];
        const params = [];
        if (soloActivos) conds.push('activo = TRUE');
        if (filtro) {
            params.push(`%${filtro}%`);
            const p = `$${params.length}`;
            conds.push(`(LOWER(ruc) LIKE ${p} OR LOWER(razon_social) LIKE ${p} OR LOWER(COALESCE(nombre_comercial,'')) LIKE ${p} OR LOWER(COALESCE(banco,'')) LIKE ${p})`);
        }
        const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
        const { rows } = await query(`SELECT * FROM proveedores ${where} ORDER BY activo DESC, razon_social ASC, id ASC`, params);
        return rows;
    }
    let lista = [...(readLocalDb().proveedores || [])];
    if (soloActivos) lista = lista.filter(p => p.activo !== false);
    if (filtro) {
        lista = lista.filter(p =>
            (p.ruc || '').toLowerCase().includes(filtro) ||
            (p.razon_social || '').toLowerCase().includes(filtro) ||
            (p.nombre_comercial || '').toLowerCase().includes(filtro) ||
            (p.banco || '').toLowerCase().includes(filtro)
        );
    }
    return lista.sort((a, b) => Number(b.activo !== false) - Number(a.activo !== false) ||
        (a.razon_social || '').localeCompare(b.razon_social || '') || a.id - b.id);
}

async function obtenerProveedor(id) {
    const num = Number(id);
    if (!Number.isSafeInteger(num) || num <= 0) return null;
    if (usePostgres) {
        return (await query('SELECT * FROM proveedores WHERE id = $1', [num])).rows[0] || null;
    }
    return (readLocalDb().proveedores || []).find(p => p.id === num) || null;
}

async function obtenerProveedorPorRuc(ruc) {
    const limpio = String(ruc || '').trim();
    if (!limpio) return null;
    if (usePostgres) {
        return (await query('SELECT * FROM proveedores WHERE ruc = $1 ORDER BY activo DESC, id DESC LIMIT 1', [limpio])).rows[0] || null;
    }
    const matches = (readLocalDb().proveedores || []).filter(p => p.ruc === limpio);
    return matches.find(p => p.activo !== false) || matches[matches.length - 1] || null;
}

async function crearProveedor(datos) {
    const metodos = Array.isArray(datos.metodos_pago) ? datos.metodos_pago : [];
    if (usePostgres) {
        const { rows } = await query(
            `INSERT INTO proveedores (ruc, razon_social, nombre_comercial, correo, telefono, banco, numero_cuenta, cci, codigo_pago_referencia, metodos_pago)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) RETURNING *`,
            [datos.ruc, datos.razon_social, datos.nombre_comercial, datos.correo, datos.telefono,
                datos.banco, datos.numero_cuenta, datos.cci, datos.codigo_pago_referencia, JSON.stringify(metodos)]
        );
        return rows[0];
    }
    const db = readLocalDb();
    db.proveedores ??= [];
    if (db.proveedores.some(p => p.activo !== false && p.ruc === datos.ruc)) {
        conflicto('proveedores_ruc_activo_unico');
    }
    const id = Math.max(0, ...db.proveedores.map(p => p.id)) + 1;
    const nuevo = { id, ...datos, metodos_pago: metodos, activo: true, created_at: new Date().toISOString() };
    db.proveedores.push(nuevo);
    writeLocalDb(db);
    return nuevo;
}

async function actualizarProveedor(id, datos) {
    const num = Number(id);
    const metodos = Array.isArray(datos.metodos_pago) ? datos.metodos_pago : [];
    if (usePostgres) {
        const { rows } = await query(
            `UPDATE proveedores
             SET ruc=$2, razon_social=$3, nombre_comercial=$4, correo=$5, telefono=$6,
                 banco=$7, numero_cuenta=$8, cci=$9, codigo_pago_referencia=$10, metodos_pago=$11::jsonb
             WHERE id=$1 RETURNING *`,
            [num, datos.ruc, datos.razon_social, datos.nombre_comercial, datos.correo, datos.telefono,
                datos.banco, datos.numero_cuenta, datos.cci, datos.codigo_pago_referencia, JSON.stringify(metodos)]
        );
        return rows[0] || null;
    }
    const db = readLocalDb();
    db.proveedores ??= [];
    const item = db.proveedores.find(p => p.id === num);
    if (!item) return null;
    if (item.activo !== false && db.proveedores.some(p => p.id !== num && p.activo !== false && p.ruc === datos.ruc)) {
        conflicto('proveedores_ruc_activo_unico');
    }
    Object.assign(item, datos, { metodos_pago: metodos });
    writeLocalDb(db);
    return item;
}

async function cambiarEstadoProveedor(id, activo) {
    const num = Number(id);
    const flag = Boolean(activo);
    if (usePostgres) {
        const { rows } = await query('UPDATE proveedores SET activo=$2 WHERE id=$1 RETURNING *', [num, flag]);
        return rows[0] || null;
    }
    const db = readLocalDb();
    db.proveedores ??= [];
    const item = db.proveedores.find(p => p.id === num);
    if (!item) return null;
    if (flag && db.proveedores.some(p => p.id !== num && p.activo !== false && p.ruc === item.ruc)) {
        conflicto('proveedores_ruc_activo_unico');
    }
    item.activo = flag;
    writeLocalDb(db);
    return item;
}

async function crear(filas, usuario) {
    if (usePostgres) {
        const result = await query(`INSERT INTO obligaciones
            (categoria,tipo_comprobante,descripcion,beneficiario,ruc_beneficiario,monto,
             fecha_emision,fecha_vencimiento,cuota_info,serie,numero,detalles,
             proveedor_id,tipo_programacion,recurrencia_id,creado_por)
            SELECT categoria,tipo_comprobante,descripcion,beneficiario,ruc_beneficiario,monto,
                   fecha_emision,fecha_vencimiento,cuota_info,serie,numero,detalles,
                   proveedor_id,COALESCE(tipo_programacion,'unico'),recurrencia_id,$2
            FROM json_populate_recordset(NULL::obligaciones, $1::json) RETURNING *`,
            [JSON.stringify(filas), usuario]);
        return result.rows;
    }
    const db = readLocalDb();
    let id = Math.max(0,...db.obligaciones.map(o => o.id));
    const acumulado = [...db.obligaciones];
    const nuevas = filas.map(fila => {
        verificarDuplicado(acumulado, fila);
        const registro = {
            proveedor_id: null,
            tipo_programacion: 'unico',
            recurrencia_id: null,
            confirmacion_pasarela: null,
            ...fila,
            id: ++id,
            estado: 'pendiente',
            creado_por: usuario,
            created_at: new Date().toISOString()
        };
        acumulado.push(registro);
        return registro;
    });
    db.obligaciones = acumulado;
    writeLocalDb(db);
    return nuevas;
}

// Reserva persistente antes de contactar a la pasarela. Nunca se almacena el token de la tarjeta.
async function cambiarEspera(id,revision,anterior,nueva) {
    if (usePostgres) return (await query(`UPDATE obligaciones SET espera_pago=$4::jsonb
        WHERE id=$1 AND estado='pendiente' AND revision=$2 AND espera_pago IS NOT DISTINCT FROM $3::jsonb
        RETURNING id`,[id,revision,anterior?JSON.stringify(anterior):null,nueva?JSON.stringify(nueva):null])).rows.length===1;
    const datos=readLocalDb();
    const o=datos.obligaciones.find(o=>o.id===id && o.estado==='pendiente');
    if (!o || (o.revision??0)!==revision || JSON.stringify(o.espera_pago??null)!==JSON.stringify(anterior??null)) return false;
    o.espera_pago=nueva;
    writeLocalDb(datos);
    return true;
}

async function listarEsperas(){
    if(usePostgres) return (await query("SELECT * FROM obligaciones WHERE estado='pendiente' AND espera_pago IS NOT NULL ORDER BY id")).rows;
    return readLocalDb().obligaciones.filter(o=>o.estado==='pendiente' && o.espera_pago);
}

// La condición se comprueba al escribir, incluso si otra sesión ya leyó el mismo registro.
async function actualizar(id, cambios, archivo, revision, salida) {
    const esMP=Boolean(cambios.confirmacion_pasarela?.payment_id && cambios.metodo_pago?.startsWith('MP ·'));
    const permiteExterna=Boolean(archivo && !esMP && !cambios.confirmacion_pasarela?.simulada);
    if (usePostgres) {
        // Solo se reciben claves construidas por el controlador.
        const campos = Object.keys(cambios).map((clave,i) => clave+' = $'+(i+2));
        const params = [id, ...Object.entries(cambios).map(([k,v]) =>
            (k === 'detalles' || k === 'confirmacion_pasarela') ? (v == null ? null : JSON.stringify(v)) : v
        )];
        const condicion = revision === undefined ? '' : ' AND revision=$'+params.push(revision);
        const guarda=esMP ? "espera_pago->>'tipo'='tarjeta'" : permiteExterna ? "espera_pago->>'tipo'='externo'" : 'FALSE';
        let sql = `UPDATE obligaciones SET ${campos.join(', ')}, espera_pago=NULL, updated_at=CURRENT_TIMESTAMP, revision=revision+1
                   WHERE id=$1 AND estado='pendiente'${condicion} AND (espera_pago IS NULL OR ${guarda}) RETURNING *`;
        if (archivo) {
            const h = params.push(archivo.huella);
            const b = params.push(archivo.base64);
            // Bloqueo, pago, PDF y vínculo forman una única sentencia también en Neon HTTP.
            let inicio = '', fin = '';
            if (salida) {
                const sid = params.push(salida.id);
                const motivo = params.push(salida.motivo);
                inicio = `alerta AS (SELECT id FROM salidas_bancarias WHERE id=$${sid}
                    AND estado='pendiente_vinculacion' FOR UPDATE),`;
                sql = sql.replace(' RETURNING *',' AND EXISTS (SELECT FROM alerta) RETURNING *');
                fin = `, vinculo AS (UPDATE salidas_bancarias SET estado='conciliada',
                    motivo_estado=$${motivo}, obligacion_id=pago.id FROM pago WHERE salidas_bancarias.id=$${sid})`;
            }
            sql = `WITH ${inicio} pago AS (${sql}), adjunto AS (
                INSERT INTO comprobantes (obligacion_id,huella,contenido)
                SELECT id,$${h},decode($${b},'base64') FROM pago
            )${fin} SELECT * FROM pago`;
        }
        return (await query(sql,params)).rows[0];
    }
    const db = readLocalDb();
    const item = db.obligaciones.find(o => o.id === id && o.estado === 'pendiente');
    if (!item || (revision !== undefined && revision !== (item.revision ?? 0))) return;
    if (item.espera_pago && !(esMP && item.espera_pago.tipo==='tarjeta') &&
        !(permiteExterna && item.espera_pago.tipo==='externo')) return;
    if (salida) {
        const alerta = db.salidas_bancarias.find(s=>s.id===salida.id && s.estado==='pendiente_vinculacion');
        if (!alerta) return;
        Object.assign(alerta,{estado:'conciliada',obligacion_id:id,motivo_estado:salida.motivo});
    }
    if (archivo) {
        if (db.obligaciones.some(o => o.estado === 'pagado' &&
            String(o.nro_operacion).replace(/^0+/, '') === String(cambios.nro_operacion).replace(/^0+/, ''))) conflicto('pago_operacion_unica');
        db.comprobantes ??= {};
        if (Object.values(db.comprobantes).some(c => c.huella === archivo.huella)) conflicto('comprobantes_huella_key');
        db.comprobantes[id] = archivo;
    } else if (!cambios.estado) verificarDuplicado(db.obligaciones, {...item,...cambios});
    if (item.espera_pago) item.espera_pago=null;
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

const camposSalida = ['hash_evento','origen','banco_origen','monto','moneda','comercio_destino',
    'tarjeta_ult4','nro_operacion','fecha_hora_evento','texto_crudo','payload_json','motivo_estado'];

async function crearSalidaBancaria(datos) {
    const fila = Object.fromEntries(camposSalida.map(k=>[k,datos[k] ?? null]));
    fila.moneda ??= 'PEN';
    if (usePostgres) {
        const params = Object.values(fila);
        const insercion = await query(`INSERT INTO salidas_bancarias (${camposSalida.join(',')})
            VALUES (${params.map((_,i)=>'$'+(i+1)).join(',')}) ON CONFLICT (hash_evento) DO NOTHING RETURNING *`,params);
        if (insercion.rows.length) return {duplicada:false,salida:insercion.rows[0]};
        const previa = await query('SELECT * FROM salidas_bancarias WHERE hash_evento=$1',[fila.hash_evento]);
        return {duplicada:true,salida:previa.rows[0]};
    }
    const db = readLocalDb();
    const lista = db.salidas_bancarias;
    const previa = lista.find(s=>s.hash_evento===fila.hash_evento);
    if (previa) return {duplicada:true,salida:previa};
    const salida = {...fila,id:(lista.at(-1)?.id || 0)+1,estado:'pendiente_vinculacion',
        obligacion_id:null,created_at:new Date().toISOString()};
    lista.push(salida);
    writeLocalDb(db);
    return {duplicada:false,salida};
}

async function listarSalidasBancarias({estado,limite}={}) {
    const n = Math.min(500,Math.max(1,Math.trunc(Number(limite)) || 100));
    if (usePostgres) return (await query(`SELECT * FROM salidas_bancarias WHERE ($1::text IS NULL OR estado=$1)
        ORDER BY created_at DESC,id DESC LIMIT $2`,[estado||null,n])).rows;
    return readLocalDb().salidas_bancarias.filter(s=>!estado||s.estado===estado).reverse().slice(0,n);
}

async function obtenerSalidaBancaria(id) {
    if (usePostgres) return (await query('SELECT * FROM salidas_bancarias WHERE id=$1',[id])).rows[0];
    return readLocalDb().salidas_bancarias.find(s=>s.id===Number(id));
}

async function actualizarSalidaBancaria(id,cambios) {
    const campos = ['estado','motivo_estado','obligacion_id'].filter(k=>Object.hasOwn(cambios,k));
    if (!campos.length) return obtenerSalidaBancaria(id);
    if (usePostgres) return (await query(`UPDATE salidas_bancarias SET ${campos.map((k,i)=>k+'=$'+(i+2)).join(',')}
        WHERE id=$1 AND estado='pendiente_vinculacion' RETURNING *`,[id,...campos.map(k=>cambios[k])])).rows[0];
    const db = readLocalDb();
    const s = db.salidas_bancarias.find(x=>x.id===Number(id)&&x.estado==='pendiente_vinculacion');
    if (!s) return;
    for (const k of campos) s[k]=cambios[k];
    writeLocalDb(db);
    return s;
}

async function estadisticasSalidas() {
    if (usePostgres) return (await query(`SELECT count(*)::int total,
        count(*) FILTER (WHERE estado='conciliada')::int conciliadas,
        count(*) FILTER (WHERE estado='pendiente_vinculacion')::int pendientes FROM salidas_bancarias`)).rows[0];
    const filas=readLocalDb().salidas_bancarias;
    return {total:filas.length,conciliadas:filas.filter(s=>s.estado==='conciliada').length,
        pendientes:filas.filter(s=>s.estado==='pendiente_vinculacion').length};
}

module.exports = {
    cambiarEspera,listarEsperas,
    crearSalidaBancaria,listarSalidasBancarias,obtenerSalidaBancaria,actualizarSalidaBancaria,estadisticasSalidas,
    guardar, preferencias, cerrar: () => pool?.end?.(), initDatabase, query,
    nombresProveedor, crear, actualizar, comprobante,
    listarProveedores, obtenerProveedor, obtenerProveedorPorRuc, crearProveedor, actualizarProveedor, cambiarEstadoProveedor,
    isPostgres: () => usePostgres
};
