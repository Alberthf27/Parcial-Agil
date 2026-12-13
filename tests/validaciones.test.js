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
    assert.equal((await api('obligaciones',datos,gerente)).status,403);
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
    const busqueda = await api('obligaciones?q=f001-00001234');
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
