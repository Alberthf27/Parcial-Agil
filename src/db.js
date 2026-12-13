const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

// Pool de conexión para Neon PostgreSQL
let pool = null;
let usePostgres = false;

// Ruta de persistencia local (sin DATABASE_URL)
const localDbPath = path.join(__dirname, '..', 'data', 'local_db.json');

// Utilidad para fechas relativas
function addDays(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().split('T')[0];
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
        return { usuarios: [], obligaciones: [] };
    }
}

function writeLocalDb(data) {
    try {
        fs.writeFileSync(localDbPath, JSON.stringify(data, null, 2), 'utf8');
    } catch (e) {
        console.error('Error escribiendo base local:', e);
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

    // 2. INSERT INTO obligaciones
    if (text.startsWith('insert into obligaciones')) {
        const newId = db.obligaciones.length > 0 ? Math.max(...db.obligaciones.map(o => o.id)) + 1 : 1;
        
        let newRecord;
        if (params.length === 7) {
            // Formato standard de cuotas/simple: [categoria, desc, bene, monto, fEmis, fVenc, cuota_info]
            newRecord = {
                id: newId,
                categoria: params[0],
                tipo_comprobante: 'Factura Electrónica',
                descripcion: params[1],
                beneficiario: params[2],
                ruc_beneficiario: null,
                monto: parseFloat(params[3]),
                fecha_emision: params[4],
                fecha_vencimiento: params[5],
                cuota_info: params[6] || null,
                estado: 'pendiente',
                fecha_pago: null,
                nro_operacion: null,
                comprobante_url: null,
                comprobante_tipo: null,
                motivo_anulacion: null,
                created_at: new Date().toISOString()
            };
        } else {
            // Formato extendido con RUC y comprobante
            newRecord = {
                id: newId,
                categoria: params[0],
                tipo_comprobante: params[1] || 'Factura Electrónica',
                descripcion: params[2],
                beneficiario: params[3],
                ruc_beneficiario: params[4] || null,
                monto: parseFloat(params[5]),
                fecha_emision: params[6],
                fecha_vencimiento: params[7],
                cuota_info: params[8] || null,
                estado: 'pendiente',
                fecha_pago: null,
                nro_operacion: null,
                comprobante_url: null,
                comprobante_tipo: null,
                motivo_anulacion: null,
                created_at: new Date().toISOString()
            };
        }

        db.obligaciones.push(newRecord);
        writeLocalDb(db);
        return { rows: [newRecord] };
    }

    // 3. UPDATE obligaciones pagar
    if (text.startsWith('update obligaciones') && text.includes("set estado = 'pagado'")) {
        // params: [fecha_pago, hora_pago, nro_operacion, comprobante_url, comprobante_tipo, metodo_pago, id]
        const id = parseInt(params[params.length - 1], 10);
        const item = db.obligaciones.find(o => o.id === id);
        if (item) {
            item.estado = 'pagado';
            item.fecha_pago = params[0];
            item.hora_pago = params[1];
            item.nro_operacion = params[2];
            item.comprobante_url = params[3];
            item.comprobante_tipo = params[4];
            item.metodo_pago = params.length > 6 ? params[5] : 'Transferencia Bancaria';
            item.updated_at = new Date().toISOString();
            writeLocalDb(db);
            return { rows: [item] };
        }
        return { rows: [] };
    }

    // 3.1 UPDATE obligaciones editar
    if (text.startsWith('update obligaciones') && text.includes('set categoria =')) {
        // params: [categoria, descripcion, beneficiario, ruc_beneficiario, monto, fecha_emision, fecha_vencimiento, cuota_info, id]
        const id = parseInt(params[8], 10);
        const item = db.obligaciones.find(o => o.id === id);
        if (item) {
            item.categoria = params[0];
            item.descripcion = params[1];
            item.beneficiario = params[2];
            item.ruc_beneficiario = params[3];
            item.monto = parseFloat(params[4]);
            item.fecha_emision = params[5];
            item.fecha_vencimiento = params[6];
            item.cuota_info = params[7] || null;
            item.updated_at = new Date().toISOString();
            writeLocalDb(db);
            return { rows: [item] };
        }
        return { rows: [] };
    }

    // 4. UPDATE obligaciones anular
    if (text.startsWith('update obligaciones') && text.includes("set estado = 'anulado'")) {
        // params: [motivo_anulacion, id]
        const id = parseInt(params[1], 10);
        const item = db.obligaciones.find(o => o.id === id);
        if (item) {
            item.estado = 'anulado';
            item.motivo_anulacion = params[0];
            item.updated_at = new Date().toISOString();
            writeLocalDb(db);
            return { rows: [item] };
        }
        return { rows: [] };
    }

    // 5. SELECT obligaciones (general o por id)
    if (text.includes('from obligaciones')) {
        if (text.includes('where id =')) {
            const id = parseInt(params[0], 10);
            const found = db.obligaciones.find(o => o.id === id);
            return { rows: found ? [found] : [] };
        }
        let items = [...db.obligaciones];
        return { rows: items };
    }

    // 6. DELETE obligaciones
    if (text.startsWith('delete from obligaciones')) {
        const id = parseInt(params[0], 10);
        const index = db.obligaciones.findIndex(o => o.id === id);
        if (index !== -1) {
            const deleted = db.obligaciones.splice(index, 1);
            writeLocalDb(db);
            return { rows: deleted };
        }
        return { rows: [] };
    }

    return { rows: [] };
}

module.exports = {
    initDatabase,
    query,
    isPostgres: () => usePostgres
};
