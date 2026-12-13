// El proceso de pruebas nunca comparte cuentas, deudas o correo con Neon.
const path = require('node:path');
require('dotenv').config({path:path.resolve(__dirname,'../.env.mp.local')});
Object.assign(process.env,{
    DATABASE_URL:'', LOCAL_DB_PATH:path.resolve(__dirname,'../data/mp-sandbox.json'),
    PAGOS_DEMO:'false', MP_SANDBOX:'true', SMTP_HOST:'', REPORTE_AUTOMATICO:'false', PORT:'3011'
});
require('../src/server').startServer();
