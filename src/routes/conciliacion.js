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
    return rows.filter(o=>o.estado==='pendiente').map(({id,estado,beneficiario,descripcion,monto,revision,proveedor_id,ruc_beneficiario,fecha_vencimiento,espera_pago})=>
        ({id,estado,beneficiario,descripcion,monto,revision,proveedor_id,ruc_beneficiario,fecha_vencimiento,espera_pago}));
}
async function conciliarSalidaConDeuda({salida:s,obligacion:o,req,manual=false}) {
    exigir(s.estado==='pendiente_vinculacion' && o?.estado==='pendiente','La salida o deuda ya cambió.',409);
    exigir(o.espera_pago?.tipo!=='tarjeta','Hay un cobro de tarjeta abierto. Verifica primero el intento original.',409);
    exigir(!s.payload_json.simulada || !o.espera_pago,'Una simulación no puede resolver un pago en espera.',409);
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
    datos.motivo_estado='Procesando alerta';
    const {duplicada,salida}=await db.crearSalidaBancaria(datos);
    if(duplicada && (salida.estado!=='pendiente_vinculacion'||salida.motivo_estado!=='Procesando alerta')) return {ok:true,duplicada:true,salida};
    return procesarGuardada(req,salida);
}

async function procesarGuardada(req,salida) {
    const {auto_match,obligacion,candidatas}=buscarCoincidencias(salida,await pendientes(),await db.listarProveedores());
    let resultado=salida;
    if(auto_match && salida.fecha_hora_evento.slice(0,16)<=ahoraPeru()) {
        try { resultado=await conciliarSalidaConDeuda({salida,obligacion,req}); }
        catch(e) {
            if(e.code!=='23505' && e.estadoHttp!==409) throw e;
            resultado=await db.actualizarSalidaBancaria(salida.id,{motivo_estado:e.estadoHttp===409?e.message:'La operación ya existe.'})
                ||await db.obtenerSalidaBancaria(salida.id);
        }
    } else {
        resultado=await db.actualizarSalidaBancaria(salida.id,{motivo_estado:'Revisar fecha, importe y destinatario.'})
            ||await db.obtenerSalidaBancaria(salida.id);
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

async function sincronizar(req,dias=1,cuenta=null) {
    const mp=require('../mercadopago');
    const prefs=await db.preferencias('mp:credenciales');
    const creds=await mp.verificarEntorno(mp.credencialesEfectivas(prefs['mp:credenciales']));
    exigir(!cuenta || creds?.comercio?.id===cuenta,'La cuenta de sincronización cambió. Vuelve a activarla.',409);
    const pagos=await mp.salidasAcreditadas(creds,undefined,dias);
    let nuevas=0,conciliadas=0;
    for(const {confirmacion,...datos} of pagos){
        const r=await procesar(req,datos,false,confirmacion);
        if(!r.duplicada) nuevas++;
        if(r.conciliada) conciliadas++;
    }
    return {ok:true,total:pagos.length,nuevas,conciliadas};
}
router.post('/sincronizar-mp',soloGerente,ruta(async(req,res)=>{
    res.json(await sincronizar(req));
}));

const prefAuto='conciliacion:automatica';
const prefEstado='conciliacion:revision';
const sistema={session:{usuario:{username:'conciliacion-programada',rol:'sistema'}}};
const leerAuto=async()=> (await db.preferencias(prefAuto))[prefAuto]??process.env.CONCILIACION_CUENTA_MP??'';
const leerEstado=async()=> (await db.preferencias(prefEstado))[prefEstado]||{};
router.post('/automatica',soloGerente,ruta(async(req,res)=>{
    exigir(typeof req.body?.activa==='boolean','Indica si deseas activar la consulta.');
    let cuenta='';
    if(req.body.activa) {
        exigir(process.env.CONCILIACION_CRON_SECRET,'El servicio programado no está configurado.',503);
        const mp=require('../mercadopago');
        const prefs=await db.preferencias('mp:credenciales');
        const creds=await mp.verificarEntorno(mp.credencialesEfectivas(prefs['mp:credenciales']));
        exigir(creds?.comercio?.id && !mp.esSandbox(creds),'Revisa las credenciales de producción.',409);
        cuenta=creds.comercio.id;
    }
    await db.guardar(prefAuto,cuenta);
    await auditoria.registrar(req,'conciliacion.automatica',cuenta?'Activada':'Desactivada');
    res.json({ok:true,activa:Boolean(cuenta)});
}));

let ejecutando;
async function revisar(){
    const previo=await leerEstado();
    const cuenta=await leerAuto();
    const ahora=Date.now();
    let fallos=0;
    const intentar=async fn=>{
        try { await fn(); } catch(e){fallos++;console.warn('Revisión de conciliación',e.estadoHttp||e.code||e.name);}
    };
    const mpRouter=require('./mercadopago');
    const esperas=await db.listarEsperas();
    for(const item of esperas) {
        const e=item.espera_pago;
        if(e.tipo!=='tarjeta' || ahora-e.inicio<60000) continue;
        if(e.ultima && ahora-e.ultima<Math.min(3600000,300000*2**Math.min(4,e.consultas-1))) continue;
        await intentar(()=>mpRouter.verificarEspera(item.id,sistema));
    }
    const alertas=await db.listarSalidasBancarias({estado:'pendiente_vinculacion',limite:500});
    for(const s of alertas.filter(s=>s.motivo_estado==='Procesando alerta')){
        await intentar(()=>procesarGuardada(sistema,s));
    }
    let ultimaSync=previo.ultimaSync;
    if(cuenta) await intentar(async()=>{
        const dias=Math.max(1,Math.min(7,Math.ceil((ahora-(ultimaSync||ahora)+3600000)/86400000)));
        await sincronizar(sistema,dias,cuenta);
        ultimaSync=ahora;
    });
    await db.guardar(prefEstado,{ultima:ahora,ultimaSync,fallos,ultimaCorrecta:fallos?previo.ultimaCorrecta:ahora});
    return {ok:!fallos};
}
router.tarea=ruta(async(req,res)=>{
    const token=process.env.CONCILIACION_CRON_SECRET;
    const recibido=req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
    exigir(token && recibido && crypto.timingSafeEqual(hash(recibido),hash(token)),'Acceso denegado.',401);
    if(!ejecutando) ejecutando=revisar().finally(()=>{ejecutando=null;});
    const resultado=await ejecutando;
    res.status(resultado.ok?200:503).json(resultado);
});

router.post('/esperas/:id',ruta(async(req,res)=>{
    const id=Number(req.params.id);
    exigir(Number.isSafeInteger(id)&&id>0,'Obligación inválida.');
    const o=(await db.query('SELECT * FROM obligaciones WHERE id = $1',[id])).rows[0];
    exigir(o?.estado==='pendiente','La obligación ya no está pendiente.',409);
    const e=o.espera_pago;
    const {accion,motivo,revision}=req.body||{};
    if(accion==='esperar'){
        exigir(!e && Number(revision)===(o.revision??0),'La obligación cambió o ya está en revisión.',409);
        const espera={tipo:'externo',inicio:Date.now(),consultas:0};
        exigir(await db.cambiarEspera(id,o.revision??0,null,espera),'Actualiza la deuda.',409);
        await auditoria.registrar(req,'pago.espera','Pago externo pendiente de confirmación #'+id);
        return res.json({ok:true,mensaje:'En espera. No se ha registrado ningún cargo.'});
    }
    exigir(e,'No hay confirmación pendiente.',409);
    if(accion==='verificar'){
        exigir(e.tipo==='tarjeta','Usa la sincronización de salidas para pagos externos.',409);
        const pagada=await require('./mercadopago').verificarEspera(id,req);
        return res.json({ok:true,mensaje:pagada?'Pago confirmado y PDF generado.':'Aún sin confirmación. No vuelvas a pagar.'});
    }
    exigir(gerente(req),'Solo gerencia puede liberar la espera.',403);
    exigir(accion==='liberar' && typeof motivo==='string' && motivo.trim().length>=8 && req.body.inicio===e.inicio,
        'Revisa el intento e indica la evidencia de que no se realizó el pago.');
    if(e.tipo==='tarjeta') {
        exigir(Date.now()-e.inicio>=900000,'Espera al menos 15 minutos y confirma con el emisor que no hubo cargo.',409);
        if(await require('./mercadopago').verificarEspera(id,req)) return res.json({ok:true,mensaje:'Pago confirmado. No se habilitó otro cargo.'});
    }
    const actual=(await db.query('SELECT * FROM obligaciones WHERE id = $1',[id])).rows[0]?.espera_pago;
    exigir(actual?.inicio===e.inicio && await db.cambiarEspera(id,o.revision??0,actual,null),'La confirmación cambió. Actualiza.',409);
    await auditoria.registrar(req,'pago.espera_liberada','#'+id+' · '+motivo.trim());
    res.json({ok:true,mensaje:'Espera cerrada sin marcar la deuda como pagada.'});
}));
router.get('/config',ruta(async(req,res)=>{
    const stats=await db.estadisticasSalidas();
    res.json({ok:true,stats,servicio:{configurado:Boolean(process.env.CONCILIACION_CRON_SECRET),
        activa:Boolean(await leerAuto()),...await leerEstado()},webhookUrl:req.protocol+'://'+req.get('host')+'/api/conciliacion/webhook',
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
