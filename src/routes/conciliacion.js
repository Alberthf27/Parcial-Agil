const crypto=require('node:crypto');
const router=require('express').Router();
const db=require('../db');
const {exigir,ahoraPeru}=require('../validacion');
const {parsearAlertaBancaria,buscarCoincidencias,centimos}=require('../conciliacion');
const {generarPDF}=require('../reportes');
const auditoria=require('../auditoria');
const clave='conciliacion:webhook_secret';
const generar=()=>crypto.randomBytes(24).toString('hex');
const hash=s=>crypto.createHash('sha256').update(s).digest();
const gerente=req=>req.session?.usuario?.rol==='gerente';
const soloGerente=(req,res,next)=>gerente(req)?next():res.status(403).json({mensaje:'Solo para gerencia.'});
const ruta=fn=>async(req,res)=>{
    res.set('Cache-Control','no-store');
    try { await fn(req,res); }
    catch(e) {
        if(e.code==='23505') return res.status(409).json({ok:false,mensaje:'Operación o comprobante ya registrado.'});
        if(!e.estadoHttp) console.error('Error en conciliación',e.code||e.name);
        res.status(e.estadoHttp||500).json({ok:false,mensaje:e.estadoHttp?e.message:'No se pudo completar la conciliación. Revisa la bandeja.'});
    }
};

async function secreto() {
    // La variable inicializa la instalación. La rotación posterior sobrevive a reinicios.
    const actual=(await db.preferencias(clave))[clave];
    if(actual) return actual;
    const nuevo=process.env.CONCILIACION_WEBHOOK_SECRET?.trim()||generar();
    if(await db.guardar(clave,nuevo,true)) return nuevo;
    return (await db.preferencias(clave))[clave];
}
async function pendientes() {
    const {rows}=await db.query('SELECT * FROM obligaciones ORDER BY fecha_vencimiento ASC');
    return rows.filter(o=>o.estado==='pendiente').map(({id,estado,beneficiario,descripcion,monto,revision,proveedor_id,ruc_beneficiario,fecha_vencimiento})=>
        ({id,estado,beneficiario,descripcion,monto,revision,proveedor_id,ruc_beneficiario,fecha_vencimiento}));
}
async function conciliarSalidaConDeuda({salida:s,obligacion:o,req,manual=false}) {
    exigir(s.estado==='pendiente_vinculacion' && o?.estado==='pendiente','La salida o deuda ya cambió.',409);
    exigir(s.moneda==='PEN' && centimos(s.monto)===centimos(o.monto),'El monto y la moneda deben coincidir.',409);
    const modo=manual?'manual':'automática';
    const fecha=s.fecha_hora_evento;
    exigir(fecha.slice(0,16)<=ahoraPeru(),'No se puede certificar una fecha futura.',409);
    const pdf=await generarPDF('Certificado de conciliación de salida',[{
        titulo:s.payload_json.simulada?'SIMULACIÓN · Registro de prueba':'Conciliación '+modo+
            (s.payload_json.mercadopago?' de salida acreditada en Mercado Pago':' de alerta reenviada'),
        lineas:[
            'Obligación #'+o.id+' · '+o.beneficiario+' · '+o.descripcion,
            'Banco de origen: '+(s.banco_origen||'Sin identificar')+' · '+s.origen,
            'Tarjeta: '+(s.tarjeta_ult4?'**** '+s.tarjeta_ult4:'No informada'),
            'Destino: '+(s.comercio_destino||'Sin identificar')+' · '+s.moneda+' '+Number(s.monto).toFixed(2),
            (s.payload_json.operacion_generada?'Referencia interna: ':'Operación: ')+s.nro_operacion,
            'Fecha y hora (Lima): '+fecha.replace('T',' '),
            'SHA-256 del evento: '+s.hash_evento,
            'CashFlow Guard registra la coincidencia. Este documento no acredita por sí solo la recepción bancaria.'
        ]
    }]);
    const tipo='application/pdf';
    const row=await db.actualizar(o.id,{
        estado:'pagado',metodo_pago:('Salida · '+(s.banco_origen||'Banco')).slice(0,50),
        fecha_pago:fecha.slice(0,10),hora_pago:fecha.slice(11,16),nro_operacion:s.nro_operacion,
        comprobante_url:'/api/obligaciones/'+o.id+'/comprobante',comprobante_tipo:tipo,
        confirmacion_pasarela:s.payload_json
    },{tipo,base64:pdf.toString('base64'),huella:hash(pdf).toString('hex')},o.revision??0,
    {id:s.id,motivo:'Conciliación '+modo});
    exigir(row,'La deuda o la alerta cambió. Actualiza la bandeja.',409);
    await auditoria.registrar(req,'pago.conciliacion_'+(manual?'manual':'auto'),
        (s.payload_json.simulada?'SIMULACIÓN · ':'')+'Salida #'+s.id+' · Deuda #'+o.id+' · '+s.moneda+' '+s.monto);
    return db.obtenerSalidaBancaria(s.id);
}

async function procesar(req,body,simulada,confirmacion) {
    const datos=parsearAlertaBancaria(body);
    datos.payload_json.simulada=simulada;
    if(confirmacion) datos.payload_json.mercadopago=confirmacion;
    const {duplicada,salida}=await db.crearSalidaBancaria(datos);
    if(duplicada) return {ok:true,duplicada:true,salida};
    const {auto_match,obligacion,candidatas}=buscarCoincidencias(datos,await pendientes(),await db.listarProveedores());
    let resultado=salida;
    if(auto_match && datos.fecha_hora_evento.slice(0,16)<=ahoraPeru()) {
        try { resultado=await conciliarSalidaConDeuda({salida,obligacion,req}); }
        catch(e) {
            if(e.code!=='23505' && e.estadoHttp!==409) throw e;
            resultado=await db.actualizarSalidaBancaria(salida.id,{motivo_estado:'La operación ya existe o cambió la deuda.'})
                ||await db.obtenerSalidaBancaria(salida.id);
        }
    }
    if(resultado.estado==='pendiente_vinculacion') {
        await auditoria.registrar(req,'salida.detectada','Salida #'+salida.id+' · '+candidatas.length+' candidatas');
    }
    return {ok:true,conciliada:resultado.estado==='conciliada',obligacion_id:resultado.obligacion_id,salida:resultado};
}

async function recibir(req,res,simulada) {
    const origen=simulada?'manual_json':req.body?.origen||'macrodroid_push';
    exigir(['manual_json','macrodroid_push','correo_bancario'].includes(origen),'Origen de webhook inválido.');
    const resultado=await procesar(req,{...req.body,origen},simulada);
    res.status(resultado.duplicada?200:201).json(resultado);
}

router.webhook=ruta(async(req,res)=>{
    const recibido=req.get('x-webhook-secret')||req.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]||req.query.secret;
    exigir(typeof recibido==='string' && recibido && crypto.timingSafeEqual(hash(recibido),hash(await secreto())),
        'Secreto de webhook inválido.',401);
    await recibir(req,res,false);
});

router.post('/sincronizar-mp',soloGerente,ruta(async(req,res)=>{
    const mp=require('../mercadopago');
    const prefs=await db.preferencias('mp:credenciales');
    const creds=await mp.verificarEntorno(mp.credencialesEfectivas(prefs['mp:credenciales']));
    const pagos=await mp.salidasAcreditadas(creds);
    let nuevas=0,conciliadas=0;
    for(const {confirmacion,...datos} of pagos){
        const r=await procesar(req,datos,false,confirmacion);
        if(!r.duplicada) nuevas++;
        if(r.conciliada) conciliadas++;
    }
    res.json({ok:true,total:pagos.length,nuevas,conciliadas});
}));
router.get('/config',ruta(async(req,res)=>{
    const stats=await db.estadisticasSalidas();
    res.json({ok:true,stats,webhookUrl:req.protocol+'://'+req.get('host')+'/api/conciliacion/webhook',
        webhookSecret:gerente(req)?await secreto():undefined});
}));
router.post('/rotar-secreto',soloGerente,ruta(async(req,res)=>{
    const webhookSecret=generar();
    await db.guardar(clave,webhookSecret);
    await auditoria.registrar(req,'conciliacion.rotacion','Se rotó el secreto del webhook');
    res.json({ok:true,webhookSecret});
}));
router.get('/salidas',ruta(async(req,res)=>{
    const [filas,deudas,proveedores]=await Promise.all([db.listarSalidasBancarias(req.query),pendientes(),db.listarProveedores()]);
    const salidas=filas.map(({texto_crudo,...s})=>({...s,candidatas:s.estado==='pendiente_vinculacion'
        ?buscarCoincidencias(s,deudas,proveedores).candidatas:[]}));
    res.json({ok:true,salidas,pendientes:deudas});
}));
async function abierta(id) {
    exigir(/^[1-9]\d{0,8}$/.test(id),'Identificador inválido.');
    const salida=await db.obtenerSalidaBancaria(Number(id));
    exigir(salida,'Salida inexistente.',404);
    exigir(salida.estado==='pendiente_vinculacion','Esta salida ya se procesó.',409);
    return salida;
}
router.post('/salidas/:id/vincular',ruta(async(req,res)=>{
    exigir(['gerente','asistente'].includes(req.session.usuario.rol),'Acceso denegado.',403);
    const salida=await abierta(req.params.id);
    const obligacion=(await pendientes()).find(o=>o.id===Number(req.body?.obligacion_id));
    exigir(obligacion,'Selecciona una deuda pendiente.',409);
    const actual=await conciliarSalidaConDeuda({salida,obligacion,req,manual:true});
    res.json({ok:true,conciliada:true,obligacion_id:actual.obligacion_id,salida:actual});
}));
router.post('/salidas/:id/descartar',soloGerente,ruta(async(req,res)=>{
    const {id}=await abierta(req.params.id);
    const motivo=String(req.body?.motivo||'').trim();
    exigir(motivo && motivo.length<=500,'Indica el motivo del descarte (máximo 500 caracteres).');
    const salida=await db.actualizarSalidaBancaria(id,{estado:'descartada',motivo_estado:motivo});
    exigir(salida,'La salida ya cambió.',409);
    await auditoria.registrar(req,'salida.descartada','Salida #'+id+' · '+motivo);
    res.json({ok:true,salida});
}));
router.post('/simular',soloGerente,ruta((req,res)=>recibir(req,res,true)));
module.exports=router;
