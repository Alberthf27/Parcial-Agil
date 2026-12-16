const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const {PDFDocument} = require('pdf-lib');
const {ahoraPeru} = require('../src/validacion');

// Nunca usar la URL del .env. La alternativa PostgreSQL debe ser una base local de pruebas vacía.
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cf-'));
process.env.LOCAL_DB_PATH = path.join(dir,'test.json');
process.env.DATABASE_URL = process.env.TEST_PG_URL || '';
if (process.env.DATABASE_URL) {
    const url = new URL(process.env.DATABASE_URL);
    assert.ok(['localhost','127.0.0.1'].includes(url.hostname) && /^\/cf_test_\d+$/.test(url.pathname));
    assert.ok(!url.searchParams.has('host') || url.searchParams.get('host').startsWith('/'));
}
process.env.SMTP_HOST = '';
Object.assign(process.env,{BREVO_API_KEY:'',RESEND_API_KEY:'',EMAIL_API_KEY:'',SMTP_FROM:'',SMTP_USER:''});
process.env.REPORTE_AUTOMATICO = 'false';
process.env.DB_AUTO_MIGRATE = 'true';
process.env.NEON_HTTP = 'false';
const app = require('../src/server');
const db = require('../src/db');
let server, base, asistente, gerente, png;
const hoy = ahoraPeru().slice(0,10);
const datos = {tipo_comprobante:'Recibo Servicios Públicos', categoria:'servicio', descripcion:'Pago de energía', beneficiario:'Compañía S.A.C.',
    ruc_beneficiario:'20999999991', monto:100, fecha_emision:hoy, fecha_vencimiento:hoy};

function api(ruta, cuerpo, cookie=asistente, method=cuerpo ? 'POST':'GET') {
    const headers = {cookie};
    if (cuerpo && !(cuerpo instanceof FormData)) {
        headers['content-type'] = 'application/json';
        cuerpo = JSON.stringify(cuerpo);
    }
    return fetch(base+ruta,{method,headers,body:cuerpo});
}
async function login(username) {
    const r = await api('auth/login',{username,password:username+'123'},'');
    assert.equal(r.status,200);
    return r.headers.get('set-cookie').split(';')[0];
}
function pagar(id, op, archivo=png, nombre='foto.png', extra={}) {
    const f = new FormData();
    for (const [k,v] of Object.entries({nro_operacion:op,fecha_pago:hoy,hora_pago:'00:00',
        metodo_pago:'Yape / Plin',declaracion:'true',...extra})) f.append(k,v);
    f.append('comprobante',new Blob([archivo],{type:nombre.endsWith('.pdf')?'application/pdf':'image/png'}),nombre);
    return api('obligaciones/'+id+'/pagar',f);
}
before(async () => {
    if (process.env.DATABASE_URL) {
        const client = new (require('pg').Client)({connectionString:process.env.DATABASE_URL});
        await client.connect();
        try {
            const tables = await client.query("SELECT FROM pg_tables WHERE schemaname='public'");
            assert.equal(tables.rowCount,0,'Usa una base de pruebas vacía.');
        } finally {
            await client.end();
        }
    }
    await db.initDatabase();
    server = app.listen(0,'127.0.0.1');
    await require('node:events').once(server,'listening');
    base = 'http://127.0.0.1:'+server.address().port+'/api/';
    asistente = await login('asistente');
    gerente = await login('gerente');
    png = await sharp({create:{width:60,height:60,channels:3,background:'red'}}).png().toBuffer();
});
after(async () => {
    server?.close();
    await db.cerrar();
    fs.rmSync(dir,{recursive:true,force:true});
});

test('Permisos y filtros estrictos',async () => {
    assert.equal((await api('obligaciones',null,'')).status,401);
    assert.equal((await api('admin/auditoria',null,asistente)).status,403);
    assert.equal((await api('admin/usuarios',null,asistente)).status,403);
    assert.equal((await api('admin/auditoria',null,gerente)).status,200);
    assert.equal((await api('dashboard/kpis')).status,403);
    for (const q of ['mes=0','mes=13','mes=2x','anio=2040','anio=2026x','mes=2&mes=3'])
        assert.equal((await api('obligaciones?'+q)).status,400);
    assert.equal((await api('dashboard/kpis?anio=2035&mes=12',null,gerente)).status,400);
    assert.equal((await api('obligaciones?anio=2035&estado=pagado')).status,400);
    assert.equal((await api('obligaciones?anio=2035&estado=programado')).status,200);
    assert.equal((await api('dashboard/export/csv?mes=42',null,gerente)).status,400);
});
test('Crear y editar rechazan datos inválidos', async () => {
    for (const cambio of [{fecha_vencimiento:'2030-02-29'},{fecha_emision:'2035-12-31',fecha_vencimiento:'2035-12-31'},
        {monto:0},{monto:'1.009'},{monto:'30x'},{descripcion:'<b>texto</b>'},{beneficiario:'123'},
        {ruc_beneficiario:'102ABCD1'},{categoria:'otro'},{generar_cuotas:true,num_cuotas:1000}]) {
        assert.equal((await api('obligaciones',{...datos,...cambio})).status,400);
        assert.equal((await api('obligaciones/1',{...datos,...cambio},asistente,'PUT')).status,400);
    }
});
test('No permite operaciones, horas ni archivos falsos', async () => {
    for (const cambio of [{nro_operacion:'123A'},{nro_operacion:'0000'},{hora_pago:'25:30'},
        {fecha_pago:'2026-02-30'},{fecha_pago:'2035-01-01'},{fecha_pago:'2020-01-01'},
        {declaracion:'false'},{metodo_pago:'otro'}])
        assert.equal((await pagar(1,'1234',png,'a.png',cambio)).status,400);
    for (const nombre of ['falso.png','falso.pdf','falso.svg'])
        assert.equal((await pagar(1,'1234',Buffer.from('texto'),nombre)).status,400);
});
test('Carrera entre pagos, imagen renombrada o con otros metadatos y operación repetida',async () => {
    const r = await Promise.all([pagar(1,'1111'),pagar(2,'2222')]);
    assert.deepEqual(r.map(x=>x.status).sort(),[200,409]);
    const id = r[0].ok ? 1 : 2;
    const otro = 3-id;
    const op = id===1 ? '1111':'2222';
    const foto = await sharp(png).withMetadata().png().toBuffer();
    assert.equal((await pagar(otro,'3333',foto,'otra.png')).status,409);
    const azul = await sharp(png).negate().png().toBuffer();
    assert.equal((await pagar(otro,op,azul)).status,409);
    assert.equal((await pagar(otro,'0'+op,azul)).status,409);
    const url = 'obligaciones/'+id;
    assert.equal((await api(url+'/anular',{motivo:'Prueba de error'})).status,409);
    assert.equal((await pagar(id,'4444',azul)).status,409);
    assert.deepEqual(Buffer.from(await (await api(url+'/comprobante',null,gerente)).arrayBuffer()),png);
    assert.equal((await pagar(otro,'3333',azul)).status,200);
});
test('PDF repetido, anulación con motivo y bloqueo de borrado',async () => {
    const doc = await PDFDocument.create();
    doc.addPage().drawText('Pago prueba');
    const pdf = await doc.save();
    assert.equal((await pagar(3,'5555',pdf,'uno.pdf')).status,200);
    assert.equal((await pagar(4,'6666',pdf,'dos.pdf')).status,409);
    assert.equal((await api('obligaciones/4',null,asistente,'DELETE')).status,405);
    assert.equal((await api('obligaciones/4/anular',{motivo:'   '})).status,400);
    assert.equal((await api('obligaciones/4/anular',{motivo:'Error de registro'})).status,200);
    assert.equal((await pagar(4,'6666')).status,409);
});
test('Cuotas a fin de mes, según el periodo de la tasa y redondeo al céntimo', () => {
    const {obligaciones} = require('../src/validacion');
    const caso = {...datos,categoria:'prestamo',tipo_comprobante:'Liquidación de Crédito',
        fecha_emision:'2024-01-31',fecha_vencimiento:'2024-01-31',generar_cuotas:true,num_cuotas:3,monto:1000};
    for (const [tipo,tasa,esperado] of [['simple',0,[333.34,333.33,333.33]],['simple',5,[350,350,350]],
            ['simple_mensual',5,[383.34,383.33,383.33]],['compuesto',5,[367.21,367.21,367.21]]]) {
        const filas = obligaciones({...caso,tasa_interes:tasa,tipo_interes:tipo});
        assert.deepEqual(filas.map(o=>o.monto),esperado);
        assert.deepEqual(filas.map(o=>o.fecha_vencimiento),['2024-02-29','2024-03-31','2024-04-30']);
    }
});

test('El correo rechaza una clave Gmail incompleta y adjunta el PDF por HTTPS', async t => {
    const user = 'demo@example.org';
    const r = await api('deudas/smtp',{host:'smtp.gmail.com',user,pass:'corta'},gerente,'PUT');
    assert.equal(r.status,400);
    assert.match((await r.json()).mensaje,/16 caracteres/);
    const rep = require('../src/reportes');
    let envios = 0;
    t.mock.method(global,'fetch',async (url,opciones)=>{
        assert.equal(url,'https://api.brevo.com/v3/smtp/email');
        const body = JSON.parse(opciones.body);
        assert.equal(body.to[0].email,user);
        assert.equal(Buffer.from(body.attachment[0].content,'base64').toString('ascii',0,5),'%PDF-');
        envios++;
        return Response.json({messageId:'prueba'},{status:201});
    });
    try {
        await db.guardar('smtp:config',{user,mode:'brevo',apiKey:'prueba-ficticia-123'});
        assert.equal(await rep.enviar(hoy.slice(0,7),user),user);
        assert.equal(envios,1);
    } finally { await db.guardar('smtp:config',null); }
});

test('Resend del servidor reemplaza SMTP antiguo y permite al gerente enviar el PDF de prueba',async t=>{
    const destino='prueba@example.org';
    const clave='re_simulada_solo_para_pruebas';
    const anterior={user:destino,host:'smtp.gmail.com',pass:'anterior'};
    await db.guardar('smtp:config',anterior);
    process.env.RESEND_API_KEY=clave;
    const real=global.fetch;
    let enviados=0;
    t.mock.method(global,'fetch',async (url,opts)=>{
        if (url.startsWith(base)) return real(url,opts);
        assert.equal(url,'https://api.resend.com/emails');
        const body=JSON.parse(opts.body);
        assert.equal(body.from,'onboarding@resend.dev');
        assert.deepEqual(body.to,[destino]);
        assert.equal(opts.headers.Authorization,'Bearer '+clave);
        assert.equal(body.attachments[0].filename,'prueba-cashflow.pdf');
        assert.equal((await PDFDocument.load(Buffer.from(body.attachments[0].content,'base64'))).getPageCount(),1);
        enviados++;
        return Response.json({id:'demo'});
    });
    try {
        const cfg=await (await api('deudas/smtp',null,gerente)).json();
        assert.equal(cfg.mode,'resend');
        assert(!JSON.stringify(cfg).includes(clave));
        assert.equal((await api('deudas/probar-correo',{destino})).status,403);
        assert.equal((await api('deudas/probar-correo',{destino},gerente)).status,200);
        assert.equal(enviados,1);
        assert.deepEqual((await db.preferencias('smtp:config'))['smtp:config'],anterior);
    } finally {
        process.env.RESEND_API_KEY='';
        await db.guardar('smtp:config',null);
    }
});

test('Cuotas sin perder céntimos y rechazo de duplicados',async () => {
    const cuerpo = {...datos,tipo_comprobante:'Liquidación de Crédito',categoria:'prestamo',generar_cuotas:true,num_cuotas:3};
    const result = await api('obligaciones',cuerpo);
    assert.equal(result.status,201);
    assert.equal((await result.json()).obligaciones.reduce((s,o)=>s+Math.round(o.monto*100),0),10000);
    assert.equal((await api('obligaciones',cuerpo)).status,409);
});

test('Dos pagos simultáneos de una deuda y cierre de sesión', async () => {
    const creado = await api('obligaciones',{...datos,monto:123.45});
    const id = (await creado.json()).obligacion.id;
    const imagen = color => sharp({create:{width:50,height:50,channels:3,background:color}}).png().toBuffer();
    const fotos = await Promise.all([imagen('green'),imagen('yellow')]);
    const respuestas = await Promise.all(fotos.map((f,i)=>pagar(id,String(8000+i),f)));
    assert.deepEqual(respuestas.map(r=>r.status).sort(),[200,409]);
    const sesion = await login('asistente');
    assert.equal((await api('auth/logout',{},sesion)).status,204);
    assert.equal((await api('obligaciones',null,sesion)).status,401);
});

test('Identidad fiscal única en alta y edición, incluso entre solicitudes simultáneas', async () => {
    const factura = {...datos, tipo_comprobante:'Factura Electrónica', serie:' f001 ', numero:' 1234 '};
    const otra = {...factura, serie:'F001', numero:'00001234', descripcion:'Otro concepto',
        monto:888, fecha_vencimiento:'2035-01-01'};
    const resultados = await Promise.all([factura, otra].map(f => api('obligaciones',f)));
    assert.deepEqual(resultados.map(r=>r.status).sort(),[201,409]);
    assert.match((await resultados.find(r=>!r.ok).json()).mensaje,/serie y número/);
    const guardada = (await resultados.find(r=>r.ok).json()).obligacion;
    assert.equal(guardada.serie,'F001');
    assert.equal(guardada.numero,'00001234');
    const segunda = await api('obligaciones',{...guardada,numero:'1235'});
    assert.equal(segunda.status,201);
    const ruta = 'obligaciones/'+(await segunda.json()).obligacion.id;
    assert.equal((await api(ruta,factura,asistente,'PUT')).status,409);
    assert.equal((await api(ruta,{...factura,numero:'1235'},asistente,'PUT')).status,200);
    assert.equal((await api('obligaciones',{...factura,ruc_beneficiario:'20999999992'})).status,201);
    assert.equal((await api('obligaciones',{...factura,serie:'F002'})).status,201);
    assert.equal((await api('obligaciones',{...factura,serie:'B001',tipo_comprobante:'Boleta de Venta'})).status,201);
    const busqueda = await api('obligaciones?vista=periodo&q=f001-00001234');
    assert.equal((await busqueda.json()).total,2);
    assert.match(await (await api('dashboard/export/csv',null,gerente)).text(),/F001-00001234/);
    assert.equal((await api(ruta+'/anular',{motivo:'Error de digitación'})).status,200);
    assert.equal((await api('obligaciones',{...factura,numero:'1235'})).status,201);
});

test('Numeración obligatoria y advertencia por razón social distinta', async () => {
    const f = {...datos,tipo_comprobante:'Factura Electrónica',serie:'F003',numero:'1',ruc_beneficiario:'20600000001'};
    for (const cambio of [{serie:''},{serie:'F-01'},{numero:'0'},{numero:'123456789'},{numero:'1E2'},
        {numero:null},{serie:null},{ruc_beneficiario:'12345678'}]) {
        assert.equal((await api('obligaciones',{...f,...cambio})).status,400);
    }
    assert.equal((await api('obligaciones',f)).status,201);
    const distinta = {...f,numero:'2',beneficiario:'Otra empresa'};
    const aviso = await api('obligaciones',distinta);
    assert.equal(aviso.status,409);
    assert.equal((await aviso.json()).confirmar_razon_social,true);
    assert.equal((await api('obligaciones',{...distinta,confirmar_razon_social:true})).status,201);
    assert.equal((await api('obligaciones',{...distinta,confirmar_razon_social:true})).status,409);
});

test('Deudas visibles, periodo explícito, permisos y PDF', async () => {
    const mes = hoy.slice(0,7);
    const {mesRelativo} = require('../src/reportes');
    const anterior = mesRelativo(mes,-1)+'-01';
    const siguiente = mesRelativo(mes,1)+'-01';
    for (const fecha of [anterior,hoy,siguiente]) {
        const respuesta = await api('obligaciones',{...datos,descripcion:'Prueba de alcance',monto:251.99,
            fecha_emision:anterior,fecha_vencimiento:fecha});
        assert.equal(respuesta.status,201);
    }
    const listar = async ruta => (await (await api(ruta)).json()).obligaciones;
    const vigentes = await listar('obligaciones');
    assert(vigentes.every(o=>o.estado==='pendiente' && o.fecha_vencimiento.slice(0,7)<=mes));
    assert.deepEqual(vigentes.filter(o=>o.descripcion==='Prueba de alcance').map(o=>o.fecha_vencimiento).sort(),[anterior,hoy]);
    const [anioAnt, mesAnt] = anterior.slice(0,7).split('-');
    const soloAtrasadas = await listar(`obligaciones?mes=${Number(mesAnt)}&anio=${anioAnt}`);
    assert(soloAtrasadas.some(o=>o.fecha_vencimiento===anterior));
    assert(!soloAtrasadas.some(o=>o.fecha_vencimiento===hoy));
    const [anioSig, mesSig] = siguiente.slice(0,7).split('-');
    const acumuladasSig = await listar(`obligaciones?mes=${Number(mesSig)}&anio=${anioSig}`);
    assert.deepEqual(acumuladasSig.filter(o=>o.descripcion==='Prueba de alcance').map(o=>o.fecha_vencimiento).sort(),[anterior,hoy,siguiente]);
    assert((await listar('obligaciones?vista=periodo')).some(o=>o.fecha_vencimiento===siguiente));
    assert.equal((await listar('obligaciones?estado=pagado')).length,0);
    assert.equal((await api('obligaciones?vista=invalida')).status,400);
    assert.equal((await api('deudas/anual')).status,403);
    assert.equal((await api('deudas/mensual?mes='+mes)).status,200);
    const {meses} = await (await api('deudas/anual',null,gerente)).json();
    assert.equal(meses.length,12);
    assert.equal(meses.at(-1).mes,mes);
    assert(meses.at(-1).total >= meses.at(-1).saldo);
    assert(meses.at(-1).pendientes.some(o=>o.concepto==='Prueba de alcance'));
    const pdf = await api('deudas/mensual?mes='+mes,null,gerente);
    assert.equal(pdf.status,200);
    assert((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount()>0);
    for (const m of [siguiente.slice(0,7),'2025-13']) {
        assert.equal((await api('deudas/mensual?mes='+m,null,gerente)).status,400);
    }
    assert.equal((await api('deudas/enviar',{mes},gerente)).status,503);
    assert.equal((await api('deudas/simular',{id:1})).status,403);
    assert.equal((await api('deudas/medios',{activos:[]},gerente,'PUT')).status,403);
});

test('Una entrega por dispositivo y día y un PDF por mes con transportes de prueba', async t=>{
    const avisos = require('../src/avisos');
    const correo = require('nodemailer');
    const entregas = [], mensajes = [];
    const push = await import('web-push');
    const enviarPush = async (sub,data,opciones)=>{
        const solicitud = push.generateRequestDetails(sub,data,opciones);
        assert(solicitud.body.length>0);
        entregas.push(JSON.parse(data));
    };
    t.mock.method(correo,'createTransport',()=>({sendMail:async mensaje=>{
        mensajes.push(mensaje);
        return {accepted:[mensaje.to],rejected:[]};
    }}));
    const sub = {endpoint:'https://fcm.googleapis.com/test',
        keys:{auth:Buffer.alloc(16).toString('base64url'),p256dh:push.generateVAPIDKeys().publicKey}};
    assert.equal((await api('deudas/dispositivo',{activo:true,suscripcion:{...sub,endpoint:'https://localhost/'}})).status,400);
    const clave = avisos.claveDispositivo(sub);
    await db.guardar(clave,sub);
    Object.assign(process.env,{SMTP_HOST:'test.invalid',SMTP_USER:'prueba',SMTP_PASS:'prueba',
        SMTP_FROM:'test@example.org',REPORTE_EMAIL:'test@example.org',REPORTE_AUTOMATICO:'true'});
    try {
        await Promise.all([avisos.revisar(enviarPush),avisos.revisar(enviarPush)]);
        assert.equal(entregas.length,1);
        assert.equal(entregas[0].hoy,hoy);
        assert(entregas[0].cantidad>0);
        const prueba = require('node:crypto').randomUUID();
        const cantidadProbada = await avisos.probarDispositivo(clave,sub,enviarPush,prueba);
        assert.equal(entregas[1].prueba,prueba);
        assert.equal(entregas[0].prueba,undefined);
        assert.equal(cantidadProbada,entregas[0].cantidad);
        assert.equal(entregas.length,2);
        await avisos.notificarHoy('Factura vence hoy',enviarPush);
        assert.equal(entregas.length,3);
        assert.equal(entregas[2].detalle,'Factura vence hoy');
        assert.equal(mensajes.length,1);
        assert.equal(mensajes[0].attachments[0].content.toString('ascii',0,5),'%PDF-');
        const envioCustom = await api('deudas/enviar',{mes:hoy.slice(0,7),destino:'profe@universidad.edu.pe'},gerente);
        assert.equal(envioCustom.status,200);
        assert.equal((await envioCustom.json()).destinatario,'profe@universidad.edu.pe');
        const cfgCorreo = await (await api('deudas/correo',null,gerente)).json();
        assert.equal(cfgCorreo.destinatario,'test@example.org', 'El envío puntual no cambia el destinatario automático');
        process.env.SMTP_HOST='';
        process.env.REPORTE_EMAIL='';
        await db.guardar('smtp:config',{host:'smtp.example.org',port:587,user:'test@example.org',pass:'simulado',from:'test@example.org'});
        await db.guardar('reporte:email','test@example.org');
        assert.equal(await require('../src/reportes').correoListo(),true);
        await avisos.notificarHoy('Prueba de fallo',async()=>{throw new Error('sin conexión');});
        await avisos.revisar(enviarPush);
        assert.equal(entregas.length,4);
        await avisos.revisar(enviarPush);
        assert.equal(entregas.length,4);
        assert.equal((await api('deudas/dispositivo',{activo:false,suscripcion:sub})).status,403);
        assert.equal((await api('deudas/dispositivo',{activo:false,suscripcion:sub},gerente)).status,200);
        assert.deepEqual(await db.preferencias('push:'),{});
    } finally {
        await db.guardar('smtp:config',null);
        await db.guardar('reporte:email',null);
        process.env.SMTP_HOST='';
        process.env.REPORTE_AUTOMATICO='false';
    }
});

test('Un comprobante admite varios conceptos y mantiene una sola deuda con total exacto', async () => {
    const detalles = [{descripcion:'Papel A4',cantidad:3,precio:'0.10'},{descripcion:'Tóner',cantidad:2,precio:12.15}];
    const factura = {...datos, categoria:'proveedores',tipo_comprobante:'Boleta de Venta',serie:'B079',
        numero:'187',monto:'24.60',detalles};
    for (const cambio of [{monto:24.61},{detalles:null},{detalles:[null]},{categoria:'prestamo'},
        ...[{cantidad:0},{cantidad:1.5},{precio:'0.101'},{precio:'-0.10'},{descripcion:'<img>'}]
            .map(valor=>({detalles:[{...detalles[0],...valor},detalles[1]]}))]) {
        assert.equal((await api('obligaciones',{...factura,...cambio})).status,400);
    }
    const alta = await api('obligaciones',factura);
    assert.equal(alta.status,201);
    const {obligacion:o} = await alta.json();
    assert.equal(o.monto,24.60);
    assert.equal(o.detalles.length,2);
    assert.equal((await api('obligaciones',{...factura,numero:'00000187',descripcion:'Otro concepto'})).status,409);
    const ruta='obligaciones/'+o.id;
    const cambio={...factura,detalles:[detalles[1]],monto:24.30,revision:o.revision};
    assert.equal((await api(ruta,cambio,gerente,'PUT')).status,200);
    assert.equal((await api(ruta,cambio,asistente,'PUT')).status,409);
    assert.equal((await pagar(o.id,'991177',png,'viejo.png',{revision:'0'})).status,409);
    const lista = (await (await api('obligaciones?q=T%C3%B3ner')).json()).obligaciones;
    assert.equal(lista.length,1);
    assert.deepEqual(lista[0].detalles,[detalles[1]]);
    const {meses} = await (await api('deudas/anual',null,gerente)).json();
    assert.deepEqual(meses.at(-1).pendientes.find(d=>d.id===o.id).detalles,[detalles[1]]);
    const foto = await sharp({create:{width:44,height:52,channels:3,background:'purple'}}).png().toBuffer();
    assert.equal((await pagar(o.id,'991177',foto,'nuevo.png',{revision:'1'})).status,200);
    assert.equal((await (await api('obligaciones?q=T%C3%B3ner')).json()).total,0);
    const pdf = await api('deudas/mensual?mes='+hoy.slice(0,7),null,gerente);
    assert.equal(pdf.status,200);
});

test('Filtro por emisión, préstamo con interés compuesto y persistencia VAPID en BD', async () => {
    const prestamoComp = await api('obligaciones', {
        categoria: 'prestamo',
        tipo_comprobante: 'Liquidación de Crédito',
        descripcion: 'Capital de trabajo compuesto',
        beneficiario: 'Banco Demo SAC',
        ruc_beneficiario: '20555111222',
        monto: '1000.00',
        fecha_emision: hoy,
        fecha_vencimiento: hoy,
        generar_cuotas: true,
        num_cuotas: 3,
        tasa_interes: 5,
        tipo_interes: 'compuesto'
    });
    assert.equal(prestamoComp.status, 201);
    const { obligaciones: cuotas } = await prestamoComp.json();
    assert.equal(cuotas.length, 3);
    const sumaCents = cuotas.reduce((acc, c) => acc + Math.round(c.monto * 100), 0);
    // Cuota francesa: 1000 * (0.05 * 1.05^3) / (1.05^3 - 1) * 3 = 1101.6257 -> 110163 céntimos
    assert.equal(sumaCents, 110163);
    assert.match(cuotas[0].descripcion, /TEM 5% comp\./);

    // Filtro por fecha de emisión del mes actual debe incluir las cuotas recién emitidas
    const mesActual = Number(hoy.slice(5, 7));
    const anioActual = Number(hoy.slice(0, 4));
    const resEmision = await api(`obligaciones?vista=emision&mes=${mesActual}&anio=${anioActual}&q=compuesto`);
    assert.equal(resEmision.status, 200);
    const dataEmision = await resEmision.json();
    assert.equal(dataEmision.total, 3);

    // Claves VAPID persistidas en BD (no disco efímero)
    const vapidPrefs = await db.preferencias('vapid:keys');
    assert.ok(vapidPrefs['vapid:keys']?.publicKey);
    assert.ok(vapidPrefs['vapid:keys']?.privateKey);
});

test('Proceso 1: Catálogo de Proveedores CRUD, permisos y validación RUC SUNAT módulo 11', async () => {
    const { validarRucSunat } = require('../src/validacion');
    // Prefijos válidos 10, 15, 16, 17, 20 con dígito verificador correcto
    for (const okRuc of ['20100047218', '20331898971', '10445566778', '15123456782', '16123456789', '17123456785']) {
        assert.equal(validarRucSunat(okRuc), true, 'Debe aceptar RUC válido ' + okRuc);
    }
    // RUC con dígito verificador incorrecto o prefijo inválido
    for (const badRuc of ['20100047219', '16123456780', '30100047218', '12345678', '2010004721A']) {
        assert.equal(validarRucSunat(badRuc), false, 'Debe rechazar RUC inválido ' + badRuc);
    }

    const nuevoProv = {
        ruc: '16123456789',
        razon_social: 'Suministros Andinos S.A.C.',
        nombre_comercial: 'Andinos Tech',
        correo: 'cobranzas@andinos.pe',
        telefono: '987654321',
        banco: 'BCP',
        numero_cuenta: '191-9876543-0-11',
        cci: '00219100987654301122',
        codigo_pago_referencia: 'PROV-001'
    };

    // Asistente no puede crear proveedores
    assert.equal((await api('proveedores', nuevoProv, asistente, 'POST')).status, 403);

    // Gerente rechaza RUC módulo 11 inválido y CCI distinto de 20 dígitos
    assert.equal((await api('proveedores', { ...nuevoProv, ruc: '16123456780' }, gerente, 'POST')).status, 400);
    assert.equal((await api('proveedores', { ...nuevoProv, cci: '12345' }, gerente, 'POST')).status, 400);

    // Gerente crea proveedor válido
    const creadoRes = await api('proveedores', nuevoProv, gerente, 'POST');
    assert.equal(creadoRes.status, 201);
    const { proveedor: prov } = await creadoRes.json();
    assert.equal(prov.ruc, '16123456789');
    assert.equal(prov.cci, '00219100987654301122');
    assert.equal(prov.activo, true);

    // Duplicado activo bloqueado con 409
    assert.equal((await api('proveedores', nuevoProv, gerente, 'POST')).status, 409);

    // Gerente edita proveedor; asistente no puede editar ni archivar
    assert.equal((await api(`proveedores/${prov.id}`, { ...nuevoProv, banco: 'BBVA' }, asistente, 'PUT')).status, 403);
    assert.equal((await api(`proveedores/${prov.id}/estado`, { activo: false }, asistente, 'PATCH')).status, 403);

    const editRes = await api(`proveedores/${prov.id}`, { ...nuevoProv, banco: 'BBVA' }, gerente, 'PUT');
    assert.equal(editRes.status, 200);
    assert.equal((await editRes.json()).proveedor.banco, 'BBVA');

    // Asistente puede listar activos
    const listAsist1 = await (await api('proveedores', null, asistente)).json();
    assert.ok(listAsist1.proveedores.some(p => p.id === prov.id));

    // Archivar proveedor: asistente deja de verlo; gerente sí puede crear uno nuevo con ese RUC o reactivarlo
    const archRes = await api(`proveedores/${prov.id}/estado`, { activo: false }, gerente, 'PATCH');
    assert.equal(archRes.status, 200);
    assert.equal((await archRes.json()).proveedor.activo, false);

    const listAsist2 = await (await api('proveedores', null, asistente)).json();
    assert.equal(listAsist2.proveedores.some(p => p.id === prov.id), false);

    // Reactivar proveedor
    const actRes = await api(`proveedores/${prov.id}/estado`, { activo: true }, gerente, 'PATCH');
    assert.equal(actRes.status, 200);
    assert.equal((await actRes.json()).proveedor.activo, true);
});

test('Proceso 2: Generación de deudas recurrentes con fechas fin de mes y visibilidad por defecto', async () => {
    const { sumarMeses } = require('../src/validacion');
    assert.equal(sumarMeses('2026-01-31', 1), '2026-02-28');
    assert.equal(sumarMeses('2028-01-31', 1), '2028-02-29');
    assert.equal(sumarMeses('2026-03-31', 1), '2026-04-30');
    assert.equal(sumarMeses('2026-01-31', 2), '2026-03-31');

    // Crear proveedor activo para vincular (RUC SUNAT válido distinto a la semilla)
    const pRes = await api('proveedores', {
        ruc: '17123456785',
        razon_social: 'Proveedor Recurrente S.A.C.',
        banco: 'BCP',
        numero_cuenta: '191-0001112-0-99',
        cci: '00219100000111209901'
    }, gerente, 'POST');
    assert.equal(pRes.status, 201);
    const { proveedor: prov } = await pRes.json();

    // Rechaza cantidad_periodos fuera de 2..12 o frecuencia inválida
    assert.equal((await api('obligaciones', {
        categoria: 'proveedores',
        tipo_comprobante: 'Factura Electrónica',
        descripcion: 'Mantenimiento mensual recurrente',
        beneficiario: prov.razon_social,
        ruc_beneficiario: prov.ruc,
        proveedor_id: prov.id,
        tipo_programacion: 'recurrente',
        frecuencia: 'semanal',
        cantidad_periodos: 4,
        monto: '450.00',
        fecha_emision: hoy,
        fecha_vencimiento: hoy
    })).status, 400);

    // Crear deuda recurrente de 4 periodos mensuales
    const recRes = await api('obligaciones', {
        categoria: 'proveedores',
        tipo_comprobante: 'Factura Electrónica',
        descripcion: 'Licencia Cloud Recurrente',
        beneficiario: prov.razon_social,
        ruc_beneficiario: prov.ruc,
        proveedor_id: prov.id,
        tipo_programacion: 'recurrente',
        frecuencia: 'mensual',
        cantidad_periodos: 4,
        monto: '450.00',
        fecha_emision: hoy,
        fecha_vencimiento: hoy
    });
    assert.equal(recRes.status, 201);
    const { obligaciones: cuotas } = await recRes.json();
    assert.equal(cuotas.length, 4);
    assert.equal(cuotas[0].tipo_programacion, 'recurrente');
    assert.equal(cuotas[0].proveedor_id, prov.id);
    assert.equal(cuotas[0].cuota_info, 'Recurrente 1 de 4');
    assert.equal(cuotas[3].cuota_info, 'Recurrente 4 de 4');
    assert.ok(cuotas[0].recurrencia_id && cuotas.every(c => c.recurrencia_id === cuotas[0].recurrencia_id));
    assert.equal(cuotas[1].fecha_vencimiento, sumarMeses(hoy, 1));
    assert.equal(cuotas[2].fecha_vencimiento, sumarMeses(hoy, 2));
    assert.equal(cuotas[3].fecha_vencimiento, sumarMeses(hoy, 3));

    // El filtro por defecto (mes actual + vencidas) muestra solo la 1ra cuota (mes actual)
    const defList = await (await api('obligaciones?q=Licencia%20Cloud%20Recurrente')).json();
    assert.equal(defList.total, 1);
    assert.equal(defList.obligaciones[0].cuota_info, 'Recurrente 1 de 4');

    // Al activar vista=futuras aparecen las 3 cuotas futuras
    const futList = await (await api('obligaciones?vista=futuras&q=Licencia%20Cloud%20Recurrente')).json();
    assert.equal(futList.total, 3);
    assert.deepEqual(futList.obligaciones.map(o => o.cuota_info), [
        'Recurrente 2 de 4',
        'Recurrente 3 de 4',
        'Recurrente 4 de 4'
    ]);
});

test('Consulta RUC/DNI local y configuración de token SUNAT/RENIEC', async () => {
    // Asistente no puede configurar token
    assert.equal((await api('proveedores/consulta-config', { token: 'sk_test_1234567890' }, asistente, 'PUT')).status, 403);

    // Consulta local por RUC ya registrado en catálogo (17123456785)
    const locRes = await api('proveedores/consultar/17123456785', null, asistente);
    assert.equal(locRes.status, 200);
    const locData = await locRes.json();
    assert.equal(locData.fuente, 'catalogo');
    assert.equal(locData.nombre, 'Proveedor Recurrente S.A.C.');

    // RUC con dígito verificador inválido devuelve 400
    assert.equal((await api('proveedores/consultar/17123456780', null, asistente)).status, 400);

    // Gerente guarda y limpia token SUNAT/RENIEC sin exponer el valor completo
    const saveTok = await api('proveedores/consulta-config', { token: 'sk_live_decolecta_987654321' }, gerente, 'PUT');
    assert.equal(saveTok.status, 200);
    const saveData = await saveTok.json();
    assert.equal(saveData.disponible, true);
    assert.match(saveData.tokenMask, /••••/);

    const delTok = await api('proveedores/consulta-config', { limpiar: true }, gerente, 'PUT');
    assert.equal(delTok.status, 200);
    assert.equal((await delTok.json()).disponible, false);

    // Registro de proveedor con DNI (8 dígitos), múltiples métodos de pago y consulta local sin gastar cuota externa
    const dniProvRes = await api('proveedores', {
        ruc: '44085317',
        razon_social: 'LEONARDO LOPEZ ELSA DIONICIA',
        nombre_comercial: 'ELSABROSO',
        telefono: '937090606',
        metodos_pago: [
            { tipo: 'cuenta_bancaria', banco: 'BCP', numero: '191-9988776-0-11', cci: '00219100998877601122' },
            { tipo: 'yape', numero: '937090606' }
        ]
    }, gerente, 'POST');
    assert.equal(dniProvRes.status, 201);
    const dniProvData = await dniProvRes.json();
    assert.equal(dniProvData.proveedor.metodos_pago.length, 2);
    assert.equal(dniProvData.proveedor.banco, 'BCP');
    assert.equal(dniProvData.proveedor.metodos_pago[1].tipo, 'yape');

    const dniLookup = await api('proveedores/consultar/44085317', null, asistente);
    assert.equal(dniLookup.status, 200);
    const dniData = await dniLookup.json();
    assert.equal(dniData.fuente, 'catalogo');
    assert.equal(dniData.tipo, 'DNI');
    assert.equal(dniData.nombre, 'LEONARDO LOPEZ ELSA DIONICIA');
});

test('Importación masiva Excel/CSV/Matriz (POST /api/obligaciones/importar)', async () => {
    // Rechazar lote vacío
    assert.equal((await api('obligaciones/importar', { registros: [] }, asistente, 'POST')).status, 400);

    // Importar lote mixto (deuda vencida + mes actual + futura) como matriz de Excel
    const hoy = ahoraPeru().slice(0, 10);
    const impRes = await api('obligaciones/importar', {
        registros: [
            {
                categoria: 'prestamo',
                tipo_comprobante: 'Cronograma Bancario',
                descripcion: 'Matriz Excel Cuota Oct',
                beneficiario: 'BCP Empresas',
                ruc_beneficiario: '20100047218',
                monto: 1245.80,
                fecha_vencimiento: '2026-10-31',
                cuota_info: 'Oct-26'
            },
            {
                categoria: 'prestamo',
                tipo_comprobante: 'Cronograma Bancario',
                descripcion: 'Matriz Excel Cuota Hoy',
                beneficiario: 'BCP Empresas',
                ruc_beneficiario: '20100047218',
                monto: 1245.80,
                fecha_vencimiento: hoy,
                cuota_info: 'Dic-26'
            },
            {
                categoria: 'proveedores',
                tipo_comprobante: 'Recibo Servicios Públicos',
                descripcion: 'Matriz Excel Cuota Futura',
                beneficiario: 'Distribuidora Matriz',
                ruc_beneficiario: '20131312955',
                monto: 540.50,
                fecha_vencimiento: '2027-02-28'
            }
        ]
    }, gerente, 'POST');
    assert.equal(impRes.status, 201);
    const impData = await impRes.json();
    assert.equal(impData.total, 3);
    assert.equal(impData.monto_total, 3032.10);

    // Verificar que las 2 exigibles (octubre vencida + hoy) salen por defecto y la futura 2027-02 se oculta
    const vis = await (await api('obligaciones?q=Matriz%20Excel')).json();
    assert.equal(vis.total, 2);
    const fut = await (await api('obligaciones?vista=futuras&q=Matriz%20Excel')).json();
    assert.equal(fut.total, 1);
    assert.equal(fut.obligaciones[0].descripcion, 'Matriz Excel Cuota Futura');
});

