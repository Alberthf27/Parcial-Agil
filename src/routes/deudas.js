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
    if (!req.body.activo) {
        exigir(req.session.usuario?.rol==='gerente','Solo el gerente puede desactivar las notificaciones del dispositivo.',403);
    }
    const clave = avisos.claveDispositivo(sub);
    await db.guardar(clave,req.body.activo ? {endpoint:sub.endpoint,keys:sub.keys,usuarioId:req.session.usuario?.id||null} : null);
    if (req.body.activo) avisos.revisar().catch(()=>console.warn('No se pudo revisar vencimientos.'));
    res.json({ok:true});
}));
router.post('/probar-aviso',ruta(async(req,res)=>{
    const sub = req.body.suscripcion;
    const prueba = req.body.prueba;
    exigir(prueba === undefined || (typeof prueba === 'string' && /^[a-f0-9-]{36}$/.test(prueba)), 'Identificador de prueba inválido.');
    const clave = avisos.claveDispositivo(sub);
    const limpio = {endpoint:sub.endpoint,keys:sub.keys};
    await db.guardar(clave,limpio);
    const cantidad = await avisos.probarDispositivo(clave,limpio,undefined,prueba);
    res.json({ok:true,cantidad});
}));

const auditoria = require('../auditoria');

router.get('/correo',admin,ruta(async(req,res)=>{
    res.json({disponible:await reportes.smtpListoAsync(), destinatario:await reportes.correoGuardado()});
}));
router.get('/smtp',admin,ruta(async(req,res)=>{
    const smtp = await reportes.obtenerSmtp();
    const mask = smtp?.apiKey ? '••••••' : '';
    res.json({
        disponible: Boolean(smtp),
        mode: smtp ? (smtp.mode || 'smtp') : null,
        origen: smtp ? smtp.origen : null,
        host: smtp ? smtp.host : 'smtp.gmail.com',
        port: smtp ? smtp.port : 587,
        user: smtp ? smtp.user : '',
        from: smtp ? smtp.from : '',
        hasPass: Boolean(smtp?.pass),
        hasApiKey: Boolean(smtp?.apiKey),
        apiKeyMask: mask,
        destinatario: await reportes.correoGuardado()
    });
}));
router.put('/smtp',admin,ruta(async(req,res)=>{
    const { host, port, user, pass, from, apiKey, destinatario, limpiar } = req.body || {};
    if (limpiar === true) {
        await db.guardar('smtp:config', null);
        await auditoria.registrar(req, 'config.smtp', 'Configuración de correo limpiada (vuelve a variables del servidor)');
        return res.json({ ok: true, disponible: await reportes.smtpListoAsync() });
    }
    const actual = await reportes.obtenerSmtp();
    const h = String(host || actual?.host || 'smtp.gmail.com').trim();
    const p = Number(port || actual?.port || 587);
    const u = String(user || actual?.user || '').trim();
    const pw = String(pass || '').trim() || actual?.pass || '';
    const key = String(apiKey || '').trim() || actual?.apiKey || '';
    const f = String(from || u || actual?.from || '').trim();
    if (typeof destinatario === 'string' && destinatario.trim()) {
        exigir(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destinatario.trim()), 'Correo destinatario por defecto inválido.');
    }

    if (actual?.origen === 'env' && actual.apiKey) {
        exigir(!apiKey && !pass,'Las credenciales de correo se administran en el servidor.');
        if (destinatario?.trim()) await db.guardar('reporte:email',destinatario.trim());
        return res.json({ok:true, disponible:true, mode:actual.mode});
    }
    if (key) {
        exigir(key.length >= 16, 'API Key de correo demasiado corta (usa una clave válida de Brevo xkeysib-... o Resend re_...).');
        const mode = key.startsWith('re_') ? 'resend' : 'brevo';
        if (mode === 'brevo') {
            exigir(u && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u), 'Para Brevo ingresa el correo remitente verificado en tu cuenta Brevo.');
        } else if (u) {
            exigir(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u), 'El correo remitente no tiene un formato válido.');
        }
        const remitente = mode === 'resend' ? (u || 'onboarding@resend.dev') : f;
        await db.guardar('smtp:config', { mode, apiKey: key, user: u, from: remitente });
        if (typeof destinatario === 'string' && destinatario.trim()) {
            await db.guardar('reporte:email', destinatario.trim());
        }
        await auditoria.registrar(req, 'config.smtp', `Correo HTTPS API actualizado (${mode.toUpperCase()} · ${u || 'default'})`);
        return res.json({ ok: true, disponible: true, mode });
    }

    exigir(h && u && pw, 'Completa una API Key HTTPS (Brevo/Resend) o bien servidor SMTP, correo y contraseña de aplicación.');
    if (h.toLowerCase() === 'smtp.gmail.com') {
        exigir(pw.replace(/\s/g, '').length === 16, 'Gmail requiere una contraseña de aplicación de 16 caracteres. En Render Free usa Brevo o Resend por HTTPS.');
    }
    exigir(/^[a-zA-Z0-9.-]{3,120}$/.test(h) && h.includes('.'), 'Servidor SMTP inválido (ej. smtp.gmail.com).');
    exigir(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u), 'El correo SMTP remitente no tiene un formato válido.');
    exigir(Number.isInteger(p) && p > 0 && p <= 65535, 'Puerto SMTP inválido.');
    await db.guardar('smtp:config', { mode: 'smtp', apiKey: '', host: h, port: p, user: u, pass: pw, from: f });
    if (typeof destinatario === 'string' && destinatario.trim()) {
        await db.guardar('reporte:email', destinatario.trim());
    }
    await auditoria.registrar(req, 'config.smtp', `SMTP actualizado (${h}:${p} · ${u})`);
    res.json({ ok: true, disponible: true, mode: 'smtp' });
}));
router.get('/anual',admin,ruta(async(req,res)=>{
    res.json({meses:reportes.anual(await reportes.deudas()),correo:await reportes.smtpListoAsync()});
}));
router.get('/mensual',ruta(async(req,res)=>{
    const pdf = await reportes.mensual(req.query.mes, req.query.filtro);
    res.type('application/pdf').set('Content-Disposition','inline; filename="deudas-'+req.query.mes+'.pdf"').send(pdf);
}));
router.post('/probar-correo',admin,ruta(async(req,res)=>{
    await reportes.enviarPrueba(req.body.destino);
    res.json({ok:true});
}));
router.post('/enviar',ruta(async(req,res)=>{
    const destino = req.session.usuario?.rol === 'gerente' ? req.body.destino : undefined;
    const destinatario = await reportes.enviar(req.body.mes, destino, req.body.filtro);
    await auditoria.registrar(req, 'reporte.enviado', `Reporte PDF ${req.body.mes} (${req.body.filtro || 'todo'}) enviado a ${destinatario}`);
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
