// Datos exclusivos de la demostración. Ignorar cualquier URL de Neon.
process.env.DATABASE_URL = '';
process.env.LOCAL_DB_PATH = require('path').join(__dirname,'../data/deudas-demo.json');
process.env.PAGOS_DEMO = 'true';
process.env.REPORTE_AUTOMATICO = 'false';
process.env.SMTP_HOST = '';
process.env.PORT = '3010';
require('../src/server').startServer();
