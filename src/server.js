const express = require('express');
const session = require('express-session');
process.env.TZ = 'America/Lima';
const morgan = require('morgan');
const path = require('path');
const db = require('./db');

const authRoutes = require('./routes/auth');
const obligacionesRoutes = require('./routes/obligaciones');
const dashboardRoutes = require('./routes/dashboard');

const mercadoPago = require('./routes/mercadopago');
const app = express();
const PORT = process.env.PORT || 3001;

// Middlewares
app.use(session({
    name:mercadoPago.habilitado() ? 'cashflow.mp' : process.env.PAGOS_DEMO === 'true' ? 'cashflow.demo' : 'connect.sid',
    secret: process.env.SESSION_SECRET || require('node:crypto').randomBytes(32).toString('hex'),
    resave:false, saveUninitialized:false,
    cookie:{httpOnly:true, sameSite:'lax', maxAge:8*3600000, secure:'auto'}
}));
app.use(morgan('dev'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Servir archivos estáticos del frontend
app.get('/vendor/lucide.js', (req, res) => res.sendFile(path.join(__dirname, '../node_modules/lucide/dist/umd/lucide.min.js')));
app.use(express.static(path.join(__dirname, '..', 'public')));

function autenticado(req,res,next) {
    if (!req.session.usuario) return res.status(401).json({ok:false, mensaje:'Inicia sesión nuevamente.'});
    res.set('Cache-Control','no-store');
    next();
}

function permitir(rol) {
    return (req,res,next) => req.session.usuario.rol === rol ? next() :
        res.status(403).json({ok:false, mensaje:'Acción no permitida para este rol.'});
}

// Servir la carpeta de comprobantes subidos
app.use('/uploads', autenticado, express.static(path.join(__dirname, '..', 'uploads')));

// Montar Rutas de API
app.use('/api/auth', authRoutes);
app.use('/api/mp', autenticado, mercadoPago.router);
app.use('/api/deudas', autenticado, require('./routes/deudas'));
app.use('/api/obligaciones', autenticado, (req,res,next) =>
    req.method === 'GET' ? next() : permitir('asistente')(req,res,next), obligacionesRoutes);
app.use('/api/dashboard', autenticado, permitir('gerente'), dashboardRoutes);

// Endpoint de salud del sistema
app.get('/api/status', (req, res) => {
    res.json({
        ok: true,
        nombre: 'Castillo Robles API',
        estado: 'operativo',
        motor_db: db.isPostgres() ? 'PostgreSQL' : 'Motor Local Persistente (Fallback)',
        timestamp: new Date().toISOString()
    });
});

// Manejo de rutas no encontradas de API
app.use('/api/*', (req, res) => {
    res.status(404).json({ ok: false, mensaje: 'Endpoint no encontrado.' });
});

// Redirigir cualquier otra petición al index.html (SPA)
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// Iniciar Servidor
async function startServer() {
    try {
        console.log('Inicializando Sistema Castillo Robles...');
        await db.initDatabase();
        if (mercadoPago.habilitado()) mercadoPago.iniciar();
        else require('./avisos').iniciar();

        app.listen(PORT, mercadoPago.habilitado() ? '127.0.0.1' : undefined, () => {
            console.log(`=======================================================`);
            console.log(`Castillo Robles escuchando en: http://localhost:${PORT}`);
            console.log(`Base de Datos:    ${db.isPostgres() ? 'PostgreSQL' : 'Local Fallback'}`);
            console.log(`=======================================================`);
        });
    } catch (error) {
        console.error('Error al iniciar el servidor', error.code || error.name);
        process.exit(1);
    }
}

if (require.main === module) startServer();
module.exports = app;
module.exports.startServer = startServer;
