const express = require('express');
const router = express.Router();
const db = require('../db');

// POST /api/auth/login
router.post('/login', async (req, res) => {
    try {
        const { username, password } = req.body;

        if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password.trim() || username.length > 50 || Buffer.byteLength(password) > 72) {
            return res.status(400).json({
                ok: false,
                mensaje: 'Debe ingresar su usuario y contraseña.'
            });
        }

        const cleanUser = username.trim().toLowerCase();
        const cleanPass = password.trim();

        const result = await db.query(
            'SELECT id, username, nombre_completo, rol FROM usuarios WHERE username = $1 AND password_hash = crypt($2, password_hash)',
            [cleanUser, cleanPass]
        );

        if (!result.rows || result.rows.length === 0) {
            return res.status(401).json({
                ok: false,
                mensaje: 'Usuario o contraseña incorrectos.'
            });
        }

        const user = result.rows[0];

        req.session.usuario = { id:user.id, username:user.username, nombre_completo:user.nombre_completo, rol:user.rol };
        res.json({
            ok: true,
            mensaje: 'Inicio de sesión exitoso.',
            usuario: req.session.usuario
        });
    } catch (error) {
        console.error('Error en /api/auth/login:', error);
        res.status(500).json({
            ok: false,
            mensaje: 'Error interno al procesar el inicio de sesión.'
        });
    }
});

router.get('/session', (req,res) => res.set('Cache-Control','no-store').json({usuario:req.session.usuario || null}));
router.post('/logout', (req,res) => req.session.destroy(() => res.clearCookie('connect.sid').sendStatus(204)));

module.exports = router;
