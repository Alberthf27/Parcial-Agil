const router = require('express').Router();
const db = require('../db');
const valid = require('../validacion');
const auditoria = require('../auditoria');
const { exigir } = valid;

const ruta = fn => (req, res, next) => fn(req, res).catch(next);
const soloGerente = (req, res, next) =>
    req.session.usuario?.rol === 'gerente'
        ? next()
        : res.status(403).json({ ok: false, mensaje: 'Solo el gerente puede gestionar el catálogo de proveedores.' });

const CLAVE_TOKEN_CONSULTA = 'consulta:decolecta_token';

async function obtenerTokenConsulta() {
    const prefs = await db.preferencias(CLAVE_TOKEN_CONSULTA);
    const web = typeof prefs[CLAVE_TOKEN_CONSULTA] === 'string' ? prefs[CLAVE_TOKEN_CONSULTA].trim() : '';
    if (web) return { token: web, origen: 'web' };
    const env = (process.env.DECOLECTA_TOKEN || process.env.APIS_NET_PE_TOKEN || '').trim();
    if (env) return { token: env, origen: 'env' };
    return null;
}

function enmascararToken(t) {
    if (!t) return '';
    return t.length <= 10 ? '••••••••' : `${t.slice(0, 6)}••••${t.slice(-4)}`;
}

async function consultarExterno(numero, token, fetchImpl = fetch) {
    const esRuc = numero.length === 11;
    const urls = esRuc
        ? [
            `https://api.decolecta.com/v1/sunat/ruc?numero=${numero}`,
            `https://api.apis.net.pe/v2/sunat/ruc?numero=${numero}`
        ]
        : [
            `https://api.decolecta.com/v1/reniec/dni?numero=${numero}`,
            `https://api.apis.net.pe/v2/reniec/dni?numero=${numero}`
        ];

    let ultimoError = null;
    for (const url of urls) {
        try {
            const res = await fetchImpl(url, {
                method: 'GET',
                signal: AbortSignal.timeout(8000),
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Accept': 'application/json'
                }
            });
            const data = await res.json().catch(() => ({}));
            if (res.status === 401 || res.status === 403) {
                ultimoError = { status: 401, mensaje: 'Token de consulta SUNAT/RENIEC inválido o vencido.' };
                continue;
            }
            if (res.status === 404 || res.status === 422) {
                ultimoError = { status: 404, mensaje: `No se encontró el ${esRuc ? 'RUC' : 'DNI'} ${numero} en ${esRuc ? 'SUNAT' : 'RENIEC'}.` };
                continue;
            }
            if (!res.ok) {
                ultimoError = { status: 502, mensaje: data?.message || 'Error consultando el padrón externo.' };
                continue;
            }
            if (esRuc) {
                const nombre = String(data.razon_social || data.razonSocial || data.nombre || '').trim();
                if (!nombre) continue;
                return {
                    fuente: 'sunat',
                    tipo: 'RUC',
                    numero,
                    nombre,
                    estado: data.estado || null,
                    condicion: data.condicion || null,
                    direccion: data.direccion || null
                };
            } else {
                const partes = [
                    data.first_name || data.nombres,
                    data.first_last_name || data.apellidoPaterno || data.apellido_paterno,
                    data.second_last_name || data.apellidoMaterno || data.apellido_materno
                ].filter(Boolean).join(' ').trim();
                const nombre = String(data.full_name || data.nombreCompleto || data.nombre || partes).trim();
                if (!nombre) continue;
                return {
                    fuente: 'reniec',
                    tipo: 'DNI',
                    numero,
                    nombre,
                    estado: 'VERIFICADO',
                    condicion: null,
                    direccion: null
                };
            }
        } catch {
            ultimoError = { status: 503, mensaje: 'Tiempo de espera agotado al consultar SUNAT/RENIEC.' };
        }
    }
    if (ultimoError) exigError(ultimoError.mensaje, ultimoError.status);
    return null;
}

function exigError(mensaje, status) {
    throw Object.assign(new Error(mensaje), { estadoHttp: status });
}

// GET /api/proveedores/consulta-config — Solo gerente
router.get('/consulta-config', soloGerente, ruta(async (req, res) => {
    const info = await obtenerTokenConsulta();
    res.json({
        ok: true,
        disponible: Boolean(info),
        origen: info ? info.origen : null,
        tokenMask: info ? enmascararToken(info.token) : null
    });
}));

// PUT /api/proveedores/consulta-config — Solo gerente
router.put('/consulta-config', soloGerente, ruta(async (req, res) => {
    if (req.body?.limpiar === true) {
        await db.guardar(CLAVE_TOKEN_CONSULTA, null);
        await auditoria.registrar(req, 'config.consulta_doc', 'Token SUNAT/RENIEC web limpiado');
        const info = await obtenerTokenConsulta();
        return res.json({ ok: true, disponible: Boolean(info), origen: info?.origen || null, tokenMask: info ? enmascararToken(info.token) : null });
    }
    const token = String(req.body?.token || '').trim();
    exigir(token.length >= 12 && token.length <= 250 && !/\s/.test(token), 'Ingresa un token válido de Decolecta / apis.net.pe.');
    await db.guardar(CLAVE_TOKEN_CONSULTA, token);
    await auditoria.registrar(req, 'config.consulta_doc', 'Token de consulta SUNAT/RENIEC actualizado');
    res.json({ ok: true, disponible: true, origen: 'web', tokenMask: enmascararToken(token) });
}));

const CLAVE_CACHE_PADRON = 'cache:padron_doc';

async function leerCachePadron(numero) {
    const prefs = await db.preferencias(CLAVE_CACHE_PADRON);
    const mapa = prefs[CLAVE_CACHE_PADRON];
    if (!mapa || typeof mapa !== 'object') return null;
    const item = mapa[numero];
    return item && item.nombre ? item : null;
}

async function guardarCachePadron(numero, datos) {
    if (!numero || !datos?.nombre) return;
    try {
        const prefs = await db.preferencias(CLAVE_CACHE_PADRON);
        const mapa = (prefs[CLAVE_CACHE_PADRON] && typeof prefs[CLAVE_CACHE_PADRON] === 'object')
            ? { ...prefs[CLAVE_CACHE_PADRON] }
            : {};
        mapa[numero] = {
            tipo: datos.tipo || (numero.length === 11 ? 'RUC' : 'DNI'),
            nombre: datos.nombre,
            estado: datos.estado || null,
            condicion: datos.condicion || null,
            direccion: datos.direccion || null,
            fuente_original: datos.fuente || null,
            cached_at: new Date().toISOString()
        };
        const claves = Object.keys(mapa);
        if (claves.length > 1000) delete mapa[claves[0]];
        await db.guardar(CLAVE_CACHE_PADRON, mapa);
    } catch {
        // Caché best-effort: no bloquear respuesta al usuario
    }
}

// GET /api/proveedores/consultar/:numero — Consulta RUC (11) o DNI (8): catálogo -> caché BD -> historial -> SUNAT/RENIEC
router.get('/consultar/:numero', ruta(async (req, res) => {
    const numero = String(req.params.numero || '').replace(/\D/g, '');
    exigir(numero.length === 8 || numero.length === 11, 'Ingresa un DNI de 8 dígitos o un RUC de 11 dígitos.');
    if (numero.length === 11) {
        exigir(valid.validarRucSunat(numero), 'RUC inválido (verifica los 11 dígitos SUNAT).');
    }

    const tipoDoc = numero.length === 11 ? 'RUC' : 'DNI';

    // 1. Buscar primero en catálogo local de proveedores (RUC o DNI) — 0 peticiones externas
    const provLocal = await db.obtenerProveedorPorRuc(numero);
    if (provLocal && provLocal.activo !== false) {
        return res.json({
            ok: true,
            fuente: 'catalogo',
            tipo: tipoDoc,
            numero,
            nombre: provLocal.razon_social,
            estado: 'CATÁLOGO',
            condicion: provLocal.banco || null,
            proveedor_id: provLocal.id
        });
    }

    // 2. Buscar en caché persistente de nuestra propia BD (consultas SUNAT/RENIEC previas) — 0 peticiones externas
    const enCache = await leerCachePadron(numero);
    if (enCache) {
        return res.json({
            ok: true,
            fuente: 'cache_bd',
            tipo: enCache.tipo || tipoDoc,
            numero,
            nombre: enCache.nombre,
            estado: enCache.estado || 'GUARDADO',
            condicion: enCache.condicion || null,
            direccion: enCache.direccion || null
        });
    }

    // 3. Buscar en obligaciones previas del sistema — 0 peticiones externas
    const previos = await db.nombresProveedor(numero, 0);
    if (previos.length > 0) {
        return res.json({
            ok: true,
            fuente: 'historial',
            tipo: tipoDoc,
            numero,
            nombre: previos[0],
            estado: 'HISTORIAL',
            condicion: null
        });
    }

    // 4. Solo si no existe en nuestra BD, consultar padrón externo SUNAT/RENIEC y guardar en caché BD
    const tokenInfo = await obtenerTokenConsulta();
    if (tokenInfo) {
        const externo = await consultarExterno(numero, tokenInfo.token);
        if (externo) {
            await guardarCachePadron(numero, externo);
            return res.json({ ok: true, ...externo });
        }
    }

    exigir(
        false,
        tokenInfo
            ? `No se encontró el ${tipoDoc} ${numero}.`
            : 'Sin coincidencias locales. Configura tu token de Decolecta en Configuración para consultar SUNAT/RENIEC en vivo.',
        404
    );
}));

router.param('id', (req, res, next, id) => {
    if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647) {
        return res.status(400).json({ ok: false, mensaje: 'Identificador de proveedor inválido.' });
    }
    next();
});

// GET /api/proveedores — Gerente ve todos o filtra por ?activo=true; Asistente solo activos
router.get('/', ruta(async (req, res) => {
    const esGerente = req.session.usuario?.rol === 'gerente';
    const soloActivos = !esGerente || req.query.activo === 'true';
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 120) : '';
    const proveedores = await db.listarProveedores({ soloActivos, q });
    res.json({ ok: true, total: proveedores.length, proveedores });
}));

// GET /api/proveedores/:id
router.get('/:id', ruta(async (req, res) => {
    const prov = await db.obtenerProveedor(Number(req.params.id));
    exigir(prov, 'Proveedor no encontrado.', 404);
    if (req.session.usuario?.rol !== 'gerente') {
        exigir(prov.activo !== false, 'Proveedor inactivo.', 404);
    }
    res.json({ ok: true, proveedor: prov });
}));

// POST /api/proveedores — Solo gerente
router.post('/', soloGerente, ruta(async (req, res) => {
    const limpio = valid.proveedor(req.body);
    const creado = await db.crearProveedor(limpio);
    await auditoria.registrar(req, 'proveedor.creado', `${creado.razon_social} (RUC ${creado.ruc})`);
    res.status(201).json({ ok: true, proveedor: creado });
}));

// PUT /api/proveedores/:id — Solo gerente
router.put('/:id', soloGerente, ruta(async (req, res) => {
    const limpio = valid.proveedor(req.body);
    const actualizado = await db.actualizarProveedor(Number(req.params.id), limpio);
    exigir(actualizado, 'Proveedor no encontrado.', 404);
    await auditoria.registrar(req, 'proveedor.editado', `${actualizado.razon_social} (RUC ${actualizado.ruc})`);
    res.json({ ok: true, proveedor: actualizado });
}));

// PATCH /api/proveedores/:id/estado — Solo gerente (archivar / reactivar)
router.patch('/:id/estado', soloGerente, ruta(async (req, res) => {
    exigir(typeof req.body?.activo === 'boolean', 'Indica si el proveedor estará activo (true o false).');
    const actualizado = await db.cambiarEstadoProveedor(Number(req.params.id), req.body.activo);
    exigir(actualizado, 'Proveedor no encontrado.', 404);
    await auditoria.registrar(
        req,
        req.body.activo ? 'proveedor.activado' : 'proveedor.archivado',
        `${actualizado.razon_social} (RUC ${actualizado.ruc})`
    );
    res.json({ ok: true, proveedor: actualizado });
}));

router.use((err, req, res, next) => {
    if (err.code === '23505') {
        return res.status(409).json({
            ok: false,
            mensaje: 'Ya existe un proveedor activo con ese mismo RUC.'
        });
    }
    res.status(err.estadoHttp || 500).json({
        ok: false,
        mensaje: err.estadoHttp ? err.message : 'Error al procesar el catálogo de proveedores.'
    });
});

module.exports = router;
