const db = require('./db');

const memoriaLocal = [];

async function registrar(req, accion, detalle = '') {
    const user = req?.session?.usuario || null;
    const usuarioId = user?.id || null;
    const usuarioNombre = user?.nombre_completo || user?.username || 'Sistema';
    const rol = user?.rol || 'sistema';
    const texto = String(detalle || '').slice(0, 500);

    try {
        if (db.isPostgres()) {
            await db.query(
                `INSERT INTO auditoria (usuario_id, usuario_nombre, rol, accion, detalle)
                 VALUES ($1, $2, $3, $4, $5)`,
                [usuarioId, usuarioNombre, rol, String(accion).slice(0, 80), texto]
            );
        } else {
            memoriaLocal.unshift({
                id: memoriaLocal.length + 1,
                usuario_id: usuarioId,
                usuario_nombre: usuarioNombre,
                rol,
                accion: String(accion).slice(0, 80),
                detalle: texto,
                created_at: new Date().toISOString()
            });
            if (memoriaLocal.length > 200) memoriaLocal.length = 200;
        }
    } catch (err) {
        console.warn('No se pudo registrar auditoría:', err.message);
    }
}

async function listar(limite = 100) {
    const max = Math.min(Math.max(1, Number(limite) || 100), 300);
    if (db.isPostgres()) {
        const { rows } = await db.query(
            `SELECT id, usuario_id, usuario_nombre, rol, accion, detalle, created_at
             FROM auditoria
             ORDER BY created_at DESC, id DESC
             LIMIT $1`,
            [max]
        );
        return rows;
    }
    return memoriaLocal.slice(0, max);
}

module.exports = { registrar, listar };
