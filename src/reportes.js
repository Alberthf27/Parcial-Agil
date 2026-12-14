const PDF = require('pdfkit');
const mail = require('nodemailer');
const db = require('./db');
const {ahoraPeru, exigir} = require('./validacion');
const Documento = require('../public/js/documento');

const fecha = d => d instanceof Date ? d.toISOString().slice(0,10) : d;
const soles = centimos => 'S/ ' + (centimos/100).toFixed(2);
const suma = filas => filas.reduce((total,o) => total + Math.round(Number(o.monto)*100),0);

function mesRelativo(periodo, desplazamiento) {
    const [y,m] = periodo.split('-').map(Number);
    return new Date(Date.UTC(y,m-1+desplazamiento,1)).toISOString().slice(0,7);
}

async function deudas() {
    const {rows} = await db.query('SELECT * FROM obligaciones ORDER BY fecha_vencimiento ASC');
    return rows.filter(o => o.estado !== 'anulado').map(o => ({...o,
        fecha_vencimiento:fecha(o.fecha_vencimiento), fecha_pago:fecha(o.fecha_pago)}))
        .sort((a,b)=>a.fecha_vencimiento.localeCompare(b.fecha_vencimiento));
}

function anual(filas, actual = ahoraPeru().slice(0,7)) {
    return Array.from({length:12}, (_,i) => {
        const mes = mesRelativo(actual,i-11);
        const grupo = filas.filter(o => o.estado !== 'anulado' && o.fecha_vencimiento.startsWith(mes));
        const pendientes = grupo.filter(o => o.estado === 'pendiente');
        return {mes,total:suma(grupo)/100, saldo:suma(pendientes)/100,
            pendientes:pendientes.map(o => ({id:o.id,fecha:o.fecha_vencimiento,concepto:o.descripcion,
                proveedor:o.beneficiario,monto:Number(o.monto),documento:Documento.etiqueta(o),detalles:o.detalles || []}))};
    });
}

function generarPDF(titulo, bloques) {
    return new Promise((resolve,reject) => {
        const doc = new PDF({size:'A4',margin:45,info:{Title:titulo}});
        const partes = [];
        doc.on('data', b=>partes.push(b));
        doc.on('error',reject);
        doc.on('end',()=>resolve(Buffer.concat(partes)));
        const cabecera = () => {
            doc.font('Helvetica-Bold').fontSize(11).fillColor('#087567').text('CASHFLOW GUARD     /     CONTROL DE PAGOS');
            doc.moveDown().fontSize(20).fillColor('#11243b').text(titulo).moveDown();
        };
        doc.on('pageAdded',cabecera);
        cabecera();
        for (const bloque of bloques) {
            if (doc.y > 675) doc.addPage();
            doc.font('Helvetica-Bold').fontSize(13).fillColor('#087567').text(bloque.titulo).moveDown(0.5);
            doc.font('Helvetica').fontSize(10).fillColor('#11243b');
            for (const linea of bloque.lineas) {
                if (doc.y + doc.heightOfString(linea) > 785) {
                    doc.addPage();
                    doc.font('Helvetica').fontSize(10);
                }
                doc.text(linea,{lineGap:2}).moveDown(0.8);
            }
            doc.moveDown();
        }
        doc.end();
    });
}

async function mensual(mes) {
    exigir(typeof mes==='string' && /^20(2\d|3[0-5])-(0[1-9]|1[0-2])$/.test(mes) &&
        mes <= ahoraPeru().slice(0,7),'Periodo inválido o futuro.');
    const filas = await deudas();
    const vencen = filas.filter(o=>o.fecha_vencimiento.startsWith(mes));
    const pagos = filas.filter(o=>o.estado==='pagado' && o.fecha_pago?.startsWith(mes))
        .sort((a,b)=>a.fecha_pago.localeCompare(b.fecha_pago));
    const desglose = o => (o.detalles || []).map(d =>
        '    ' + d.descripcion + '   ·   ' + d.cantidad + ' x ' + soles(Math.round(d.precio*100)) +
        '   =   ' + soles(Documento.subtotal(d.cantidad,d.precio)));
    const detalle = o => [o.beneficiario, Documento.etiqueta(o), o.descripcion, soles(suma([o]))].filter(Boolean).join('  |  ');
    return generarPDF((process.env.PAGOS_DEMO === 'true' ? 'DEMO · ' : '') + 'Reporte mensual · ' + mes, [
        {titulo:'Vencimientos del periodo   '+soles(suma(vencen)),lineas:vencen.length ?
            vencen.flatMap(o=>[o.fecha_vencimiento+' · '+o.estado.toUpperCase()+'   '+detalle(o), ...desglose(o)]) : ['Sin vencimientos.']},
        {titulo:'Pagos registrados en el mes   '+soles(suma(pagos)),lineas:pagos.length ?
            pagos.flatMap(o=>[detalle(o)+'\n'+[o.fecha_pago,o.metodo_pago || 'Método sin registrar','Operación '+(o.nro_operacion || 'sin registrar')].join('  |  '),
                ...(o.fecha_vencimiento.startsWith(mes) ? [] : desglose(o))]) : ['Sin pagos.']},
        {titulo:'Criterio del informe',lineas:['Estado al '+ahoraPeru().slice(0,10)+' (Lima). Los pagos pueden corresponder a deudas de otros meses. Los totales de ambas secciones no se suman.']}
    ]);
}

function smtpEnv() {
    const host = (process.env.SMTP_HOST || '').trim();
    const user = (process.env.SMTP_USER || '').trim();
    const pass = (process.env.SMTP_PASS || '').trim();
    const from = (process.env.SMTP_FROM || '').trim() || user;
    const port = Number(process.env.SMTP_PORT || 587);
    if (!host || !user || !pass || !from) return null;
    return { host, port, user, pass, from, origen: 'env' };
}

async function obtenerSmtp() {
    const prefs = await db.preferencias('smtp:config');
    const saved = prefs['smtp:config'];
    if (saved && typeof saved === 'object' && saved.host && saved.user && saved.pass) {
        return {
            host: String(saved.host).trim(),
            port: Number(saved.port || 587),
            user: String(saved.user).trim(),
            pass: String(saved.pass).trim(),
            from: String(saved.from || saved.user).trim(),
            origen: 'web'
        };
    }
    return smtpEnv();
}

function smtpListo() {
    return Boolean(smtpEnv());
}

async function smtpListoAsync() {
    return Boolean(await obtenerSmtp());
}

async function correoGuardado() {
    const prefs = await db.preferencias('reporte:email');
    const guardado = prefs['reporte:email'];
    if (typeof guardado === 'string' && guardado.trim()) return guardado.trim();
    return (process.env.REPORTE_EMAIL || '').trim();
}

function correoListo() {
    return smtpListo() && Boolean(process.env.REPORTE_EMAIL);
}

async function enviar(mes, destino) {
    const smtp = await obtenerSmtp();
    exigir(smtp,'Falta configurar el correo SMTP (puedes hacerlo en el módulo Configuración).',503);
    const correoDestino = typeof destino === 'string' && destino.trim() ? destino.trim() : await correoGuardado();
    exigir(correoDestino && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correoDestino),'Ingresa un correo destinatario válido para recibir el reporte PDF.',400);
    if (typeof destino === 'string' && destino.trim()) {
        await db.guardar('reporte:email', correoDestino);
    }
    const { host, port, user, pass, from } = smtp;
    const content = await mensual(mes);
    const transport = mail.createTransport({host,port,secure:port===465,requireTLS:port!==465,auth:{user,pass}});
    const entrega = await transport.sendMail({from,to:correoDestino,subject:'CashFlow Guard | Reporte '+mes,
        text:'Se adjunta el reporte de vencimientos y pagos del periodo '+mes+'.',
        attachments:[{filename:'deudas-'+mes+'.pdf',content,contentType:'application/pdf'}]});
    exigir(entrega.accepted.length && !entrega.rejected.length,'El servidor de correo rechazó el envío.',502);
    return correoDestino;
}

module.exports = {anual, deudas, mensual, enviar, correoListo, smtpListo, smtpListoAsync, obtenerSmtp, correoGuardado, mesRelativo, generarPDF};
