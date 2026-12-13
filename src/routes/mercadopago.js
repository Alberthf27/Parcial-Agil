const crypto = require('node:crypto');
const router = require('express').Router();
const db = require('../db');
const mp = require('../mercadopago');
const {exigir} = require('../validacion');
const {generarPDF} = require('../reportes');

function habilitado() {
    return process.env.MP_SANDBOX==='true' && process.env.NODE_ENV!=='production' &&
        !process.env.DATABASE_URL && !db.isPostgres() && process.env.PAGOS_DEMO!=='true' &&
        require('node:path').basename(process.env.LOCAL_DB_PATH || '')==='mp-sandbox.json';
}
const clave = 'mp:config';
async function configuracion(cuenta) {
    const config = (await db.preferencias(clave))[clave];
    if (cuenta && config?.vendedor===cuenta.vendedor && config.comprador===cuenta.comprador) return config;
    return {medios:[],ruc:''};
}
function ruta(rol,fn) {
    return async (req,res,next)=>{
        try {
            exigir(habilitado(),'Solo disponible en el entorno de pruebas.',403);
            exigir(req.session.usuario.rol===rol,'Perfil no autorizado.',403);
            exigir(req.is('application/json'),'Se requiere JSON.',415);
            const cuenta = mp.credenciales();
            exigir(cuenta,'Faltan las credenciales de prueba de Mercado Pago.',503);
            res.json(await fn(req.body,cuenta));
        } catch(e) { next(e); }
    };
}
router.get('/config',async(req,res,next)=>{
    try {
        if (!habilitado()) return res.json({sandbox:false});
        const cuenta = mp.credenciales();
        const {ruc,medios} = await configuracion(cuenta);
        res.json({sandbox:true,configurado:!!cuenta,ruc,medios,
            vendedor:req.session.usuario.rol==='gerente' ? cuenta?.vendedor : undefined});
    } catch(e) { next(e); }
});
router.put('/config',ruta('gerente',async({ruc,medios},cuenta)=>{
    exigir(typeof ruc==='string' && /^(10|15|17|20)\d{9}$/.test(ruc),'Ingresa el RUC del proveedor de prueba.');
    exigir(Array.isArray(medios) && medios.length<=2 &&
        medios.every(m=>typeof m==='string' && Object.hasOwn(mp.tipos,m)),'Medios inválidos.');
    const deudas = (await db.query('SELECT * FROM obligaciones')).rows;
    exigir(deudas.some(d=>d.categoria==='proveedores' && d.ruc_beneficiario===ruc),'El RUC no corresponde a un proveedor registrado.');
    exigir(!deudas.some(d=>d.mpIntento),'Hay un pago en curso. Verifícalo antes de modificar la configuración.',409);
    await db.guardar(clave,{ruc,medios:[...new Set(medios)],vendedor:cuenta.vendedor,comprador:cuenta.comprador});
    return {ok:true};
}));

async function deuda(id) {
    exigir(Number.isSafeInteger(id) && id>0,'Identificador inválido.');
    const item = (await db.query('SELECT * FROM obligaciones WHERE id = $1',[id])).rows[0];
    exigir(item?.categoria==='proveedores','Se requiere una deuda de proveedor.',409);
    return item;
}
function respuesta(intento,estado) {
    const abrir = ['esperando','rechazado'].includes(estado) && Date.now()<Date.parse(intento.vence);
    return {estado,medio:intento.medio,url:abrir ? intento.url : undefined};
}

// Este servidor de pruebas trabaja con un único proceso y un JSON exclusivo.
const ocupadas = new Set();
async function exclusivo(id,fn) {
    exigir(!ocupadas.has(id),'Hay una consulta en curso. Espera unos segundos.',409);
    ocupadas.add(id);
    try { return await fn(); } finally { ocupadas.delete(id); }
}

router.post('/iniciar',ruta('asistente',({id,revision,medio,confirmado},cuenta)=>exclusivo(id,async()=>{
    const item = await deuda(id);
    exigir(item.estado==='pendiente' && confirmado===true,'Confirma una deuda pendiente.',409);
    const config = await configuracion(cuenta);
    exigir(config.ruc===item.ruc_beneficiario && config.medios.includes(medio),'El gerente debe autorizar el proveedor y el medio.',403);
    exigir(!item.mpIntento && revision===(item.revision ?? 0),'Actualiza la deuda y consulta el pago en curso.',409);
    const intento = {referencia:crypto.randomUUID(),centimos:Math.round(item.monto*100),medio,
        vendedor:cuenta.vendedor,comprador:cuenta.comprador,vence:new Date(Date.now()+1800000).toISOString()};
    const preferencia = await mp.crear(cuenta,intento);
    const vigente = await configuracion(cuenta);
    exigir(vigente.ruc===config.ruc && vigente.medios.includes(medio),'La configuración cambió.',409);
    const mpIntento = {...intento,...preferencia};
    const guardada = await db.actualizar(id,{mpIntento},null,revision);
    exigir(guardada,'La deuda cambió. Actualiza la lista.',409);
    return respuesta(mpIntento,'esperando');
})));

async function verificar(id,cuenta) {
    const item = await deuda(id);
    if (item.estado==='pagado' && item.nro_operacion?.startsWith('MP-')) return {estado:'aprobado'};
    const intento = item.mpIntento;
    exigir(intento && item.estado==='pendiente','Sin operación activa.',409);
    exigir(intento.vendedor===cuenta.vendedor && intento.comprador===cuenta.comprador &&
        intento.centimos===Math.round(item.monto*100),'La cuenta o el monto cambiaron.',409);
    const resultado = await mp.consultar(cuenta,intento);
    if (resultado.estado==='expirado') {
        await db.actualizar(id,{mpIntento:null},null,item.revision);
        return resultado;
    }
    if (resultado.estado!=='aprobado') return respuesta(intento,resultado.estado);
    const fecha = new Date(Date.parse(resultado.fecha)-5*3600000).toISOString();
    const codigo = 'MP-'+resultado.operacion;
    const metodo = 'Mercado Pago · '+intento.medio+' (prueba)';
    const pdf = await generarPDF('PRUEBA · Sin valor bancario',[{titulo:metodo,lineas:[
        item.beneficiario+' · RUC '+item.ruc_beneficiario,item.descripcion,
        'Importe S/ '+item.monto.toFixed(2),'Operación '+codigo,'Referencia '+intento.referencia,
        'Fecha en Lima '+fecha.slice(0,16).replace('T',' ')]}]);
    const row = await db.actualizar(id,{estado:'pagado',mpIntento:null,metodo_pago:metodo,nro_operacion:codigo,
        fecha_pago:fecha.slice(0,10),hora_pago:fecha.slice(11,16),comprobante_tipo:'application/pdf',
        comprobante_url:'/api/obligaciones/'+id+'/comprobante'},
        {tipo:'application/pdf',base64:pdf.toString('base64'),huella:crypto.createHash('sha256').update(pdf).digest('hex')},item.revision);
    exigir(row,'La deuda cambió durante la verificación.',409);
    return {estado:'aprobado'};
}
router.post('/verificar',ruta('asistente',({id},cuenta)=>exclusivo(id,()=>verificar(id,cuenta))));
router.use((err,req,res,next)=>{
    res.status(err.estadoHttp || 500).json({mensaje:err.estadoHttp ? err.message : 'No se pudo verificar la operación de prueba.'});
});
function iniciar() {
    if (!habilitado()) return;
    const revisar = async()=>{
        const cuenta = mp.credenciales();
        if (!cuenta) return;
        for (const d of (await db.query('SELECT * FROM obligaciones')).rows) {
            if (!d.mpIntento || ocupadas.has(d.id)) continue;
            await exclusivo(d.id,()=>verificar(d.id,cuenta)).catch(()=>console.warn('Pago de prueba pendiente de verificación.',d.id));
        }
    };
    setInterval(()=>revisar().catch(()=>console.warn('Revisión de pagos no disponible.')),30000).unref();
}
module.exports = {router,iniciar,habilitado};
