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
