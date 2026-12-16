const router = require('express').Router();
const db = require('../db');
const auditoria = require('../auditoria');
const { exigir } = require('../validacion');

const ruta = fn => (req, res, next) => fn(req, res).catch(next);

// GET /api/admin/auditoria
router.get('/auditoria', ruta(async (req, res) => {
    const eventos = await auditoria.listar(req.query.limite || 100);
    res.json({ ok: true, eventos });
}));

// GET /api/admin/usuarios
router.get('/usuarios', ruta(async (req, res) => {
    if (!db.isPostgres()) {
        return res.json({
            ok: true,
            usuarios: [
                { id: 1, username: 'gerente', nombre_completo: 'Carlos Mendoza', rol: 'gerente', created_at: new Date().toISOString() },
                { id: 2, username: 'asistente', nombre_completo: 'Ana Morales', rol: 'asistente', created_at: new Date().toISOString() }
            ]
        });
    }
    const { rows } = await db.query(
        'SELECT id, username, nombre_completo, rol, created_at FROM usuarios ORDER BY id ASC'
    );
    res.json({ ok: true, usuarios: rows });
}));

// POST /api/admin/usuarios
router.post('/usuarios', ruta(async (req, res) => {
    exigir(db.isPostgres(), 'La gestión de usuarios requiere PostgreSQL activo.', 503);
    const username = String(req.body?.username || '').trim().toLowerCase();
    const nombre = String(req.body?.nombre_completo || '').trim();
    const rol = String(req.body?.rol || '').trim();
    const password = String(req.body?.password || '').trim();

    exigir(/^[a-z0-9._-]{3,40}$/.test(username), 'El usuario debe tener entre 3 y 40 caracteres (letras, números, punto o guion).');
    exigir(nombre.length >= 2 && nombre.length <= 120 && !/[<>]/.test(nombre), 'Ingresa un nombre completo válido (2 a 120 caracteres).');
    exigir(['gerente', 'asistente'].includes(rol), 'El rol debe ser gerente o asistente.');
    exigir(password.length >= 6 && Buffer.byteLength(password) <= 72, 'La contraseña debe tener al menos 6 caracteres.');

    try {
        const { rows } = await db.query(
            `INSERT INTO usuarios (username, password_hash, nombre_completo, rol)
             VALUES ($1, crypt($2, gen_salt('bf', 10)), $3, $4)
             RETURNING id, username, nombre_completo, rol, created_at`,
            [username, password, nombre, rol]
        );
        await auditoria.registrar(req, 'usuario.creado', `Usuario @${username} (${rol}) creado para ${nombre}`);
        res.status(201).json({ ok: true, usuario: rows[0] });
    } catch (err) {
        if (err.code === '23505') exigir(false, `El usuario "${username}" ya existe.`, 409);
        throw err;
    }
}));

// PATCH /api/admin/usuarios/:id
router.patch('/usuarios/:id', ruta(async (req, res) => {
    exigir(db.isPostgres(), 'La gestión de usuarios requiere PostgreSQL activo.', 503);
    const id = Number(req.params.id);
    exigir(Number.isSafeInteger(id) && id > 0, 'ID de usuario inválido.');

    const actual = (await db.query('SELECT id, username, nombre_completo, rol FROM usuarios WHERE id = $1', [id])).rows[0];
    exigir(actual, 'Usuario no encontrado.', 404);

    const nombre = req.body?.nombre_completo !== undefined ? String(req.body.nombre_completo).trim() : actual.nombre_completo;
    const rol = req.body?.rol !== undefined ? String(req.body.rol).trim() : actual.rol;
    const password = req.body?.password !== undefined ? String(req.body.password).trim() : '';

    exigir(nombre.length >= 2 && nombre.length <= 120 && !/[<>]/.test(nombre), 'Nombre inválido.');
    exigir(['gerente', 'asistente'].includes(rol), 'Rol inválido.');
    if (actual.rol === 'gerente' && rol !== 'gerente') {
        const { rows: gerentes } = await db.query("SELECT COUNT(*)::int AS total FROM usuarios WHERE rol = 'gerente'");
        exigir(gerentes[0].total > 1, 'Debe quedar al menos un gerente activo en el sistema.', 409);
    }

    let updated;
    if (password) {
        exigir(password.length >= 6 && Buffer.byteLength(password) <= 72, 'La contraseña debe tener al menos 6 caracteres.');
        updated = (await db.query(
            `UPDATE usuarios SET nombre_completo = $1, rol = $2, password_hash = crypt($3, gen_salt('bf', 10))
             WHERE id = $4 RETURNING id, username, nombre_completo, rol, created_at`,
            [nombre, rol, password, id]
        )).rows[0];
    } else {
        updated = (await db.query(
            `UPDATE usuarios SET nombre_completo = $1, rol = $2
             WHERE id = $3 RETURNING id, username, nombre_completo, rol, created_at`,
            [nombre, rol, id]
        )).rows[0];
    }

    await auditoria.registrar(req, 'usuario.editado', `Usuario @${actual.username} actualizado (${nombre} · ${rol}${password ? ' · clave cambiada' : ''})`);
    res.json({ ok: true, usuario: updated });
}));

// DELETE /api/admin/usuarios/:id
router.delete('/usuarios/:id', ruta(async (req, res) => {
    exigir(db.isPostgres(), 'La gestión de usuarios requiere PostgreSQL activo.', 503);
    const id = Number(req.params.id);
    exigir(Number.isSafeInteger(id) && id > 0, 'ID de usuario inválido.');
    exigir(id !== req.session.usuario.id, 'No puedes eliminar tu propia cuenta activa.', 409);

    const actual = (await db.query('SELECT id, username, rol FROM usuarios WHERE id = $1', [id])).rows[0];
    exigir(actual, 'Usuario no encontrado.', 404);
    if (actual.rol === 'gerente') {
        const { rows: gerentes } = await db.query("SELECT COUNT(*)::int AS total FROM usuarios WHERE rol = 'gerente'");
        exigir(gerentes[0].total > 1, 'Debe quedar al menos un gerente activo en el sistema.', 409);
    }

    await db.query('DELETE FROM usuarios WHERE id = $1', [id]);
    const subs = await db.preferencias('push:');
    for (const [clave, sub] of Object.entries(subs)) {
        if (sub && Number(sub.usuarioId) === id) {
            await db.guardar(clave, null);
        }
    }
    await auditoria.registrar(req, 'usuario.eliminado', `Usuario @${actual.username} (${actual.rol}) eliminado`);
    res.json({ ok: true });
}));

router.use((err, req, res, next) => {
    res.status(err.estadoHttp || 500).json({
        ok: false,
        mensaje: err.estadoHttp ? err.message : 'Error en administración.'
    });
});

module.exports = router;
