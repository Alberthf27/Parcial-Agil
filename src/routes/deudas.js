const router = require('express').Router();
const db = require('../db');
const {exigir, ahoraPeru} = require('../validacion');
const reportes = require('../reportes');
const avisos = require('../avisos');
const crypto = require('node:crypto');

const ruta = fn => (req,res,next)=>fn(req,res).catch(next);
const admin = (req,res,next)=>req.session.usuario.rol==='gerente' ? next() :
    res.status(403).json({ok:false,mensaje:'Se requiere el perfil de administración.'});

router.get('/clave',ruta(async(req,res)=>res.json({clave:(await avisos.vapid()).publicKey})));
router.post('/dispositivo',ruta(async(req,res)=>{
    const sub = req.body.suscripcion;
    exigir(typeof req.body.activo==='boolean','Indica si deseas activar los avisos.');
    const clave = avisos.claveDispositivo(sub);
    await db.guardar(clave,req.body.activo ? {endpoint:sub.endpoint,keys:sub.keys} : null);
    if (req.body.activo) avisos.revisar().catch(()=>console.warn('No se pudo revisar vencimientos.'));
    res.json({ok:true});
}));
router.post('/probar-aviso',ruta(async(req,res)=>{
    const sub = req.body.suscripcion;
    const clave = avisos.claveDispositivo(sub);
    const limpio = {endpoint:sub.endpoint,keys:sub.keys};
    await db.guardar(clave,limpio);
    const cantidad = await avisos.probarDispositivo(clave,limpio);
    res.json({ok:true,cantidad});
}));

router.get('/correo',admin,ruta(async(req,res)=>{
    res.json({disponible:reportes.smtpListo(), destinatario:await reportes.correoGuardado()});
}));
router.get('/anual',admin,ruta(async(req,res)=>{
    res.json({meses:reportes.anual(await reportes.deudas()),correo:reportes.smtpListo()});
}));
router.get('/mensual',admin,ruta(async(req,res)=>{
    const pdf = await reportes.mensual(req.query.mes);
    res.type('application/pdf').set('Content-Disposition','inline; filename="deudas-'+req.query.mes+'.pdf"').send(pdf);
}));
router.post('/enviar',admin,ruta(async(req,res)=>{
    const destinatario = await reportes.enviar(req.body.mes, req.body.destino);
    res.json({ok:true, destinatario});
}));

// La simulación nunca usa la base configurada en .env ni una cuenta financiera.
function demo() {
    return process.env.PAGOS_DEMO==='true' && !process.env.DATABASE_URL &&
        process.env.NODE_ENV!=='production' && process.env.LOCAL_DB_PATH?.endsWith('deudas-demo.json');
}
const medios = ['Billetera digital','Tarjeta'];
async function activos() {
    return (await db.preferencias('medios:demo'))['medios:demo'] || [];
}
router.get('/medios',ruta(async(req,res)=>{
    res.json({demo:!!demo(),activos:demo()?await activos():[]});
}));
router.put('/medios',admin,ruta(async(req,res)=>{
    exigir(demo(),'Solo disponible en la base de demostración.',403);
    const lista = req.body.activos;
    exigir(Array.isArray(lista) && lista.length<=2 && lista.every(m=>medios.includes(m)),'Medios inválidos.');
    await db.guardar('medios:demo',[...new Set(lista)]);
    res.json({ok:true});
}));
router.post('/simular',ruta(async(req,res)=>{
    exigir(demo() && req.session.usuario.rol==='asistente','Simulación deshabilitada.',403);
    const {id,medio,confirmado} = req.body;
    exigir(Number.isInteger(id) && confirmado===true && (await activos()).includes(medio),'Confirma un medio habilitado.');
    const item = (await db.query('SELECT * FROM obligaciones WHERE id = $1',[id])).rows[0];
    exigir(item?.categoria==='proveedores' && item.estado==='pendiente','Solo para proveedores pendientes.',409);
    exigir(req.body.monto===Number(item.monto),'El importe cambió. Actualiza la lista.',409);
    const codigo = 'DEMO-'+crypto.randomUUID();
    const ahora = ahoraPeru();
    const archivo = await reportes.generarPDF('SIMULACIÓN · SIN VALOR BANCARIO',[
        {titulo:medio+' · S/ '+Number(item.monto).toFixed(2),lineas:[item.beneficiario, item.descripcion,codigo,ahora]}]);
    const row = await db.actualizar(id,{estado:'pagado',fecha_pago:ahora.slice(0,10),hora_pago:ahora.slice(11),
        nro_operacion:codigo,metodo_pago:'DEMO · '+medio,comprobante_tipo:'application/pdf',
        comprobante_url:'/api/obligaciones/'+id+'/comprobante'},
        {tipo:'application/pdf',huella:crypto.createHash('sha256').update(archivo).digest('hex'),base64:archivo.toString('base64')});
    exigir(row,'La deuda ya no está pendiente.',409);
    res.json({ok:true});
}));
router.use((err,req,res,next)=>{
    res.status(err.estadoHttp || 500).json({ok:false,mensaje:err.estadoHttp ? err.message : 'No se pudo completar la solicitud. Revisa la configuración del servidor.'});
});
module.exports = router;
