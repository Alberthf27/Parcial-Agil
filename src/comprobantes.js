const {createHash} = require('node:crypto');
const sharp = require('sharp');
const {PDFDocument} = require('pdf-lib');
const {extname} = require('node:path');
const {exigir} = require('./validacion');

async function huella(file) {
    exigir(file?.size > 0, 'Adjunta un comprobante no vacío.');
    const ext = extname(file.originalname).toLowerCase().replace('.jpg', '.jpeg').slice(1);
    const pdf = ext === 'pdf';
    exigir(['jpeg','png','webp','pdf'].includes(ext) && file.mimetype === (pdf ? 'application/pdf' : 'image/'+ext),
        'Adjunta una imagen JPG, PNG, WEBP o PDF con su extensión original.');
    const hash = createHash('sha256');
    try {
        if (pdf) {
            const bytes = file.buffer;
            exigir(bytes.subarray(0,5).toString() === '%PDF-' && bytes.subarray(-1024).includes('%%EOF'), 'PDF inválido.');
            const doc = await PDFDocument.load(bytes, {throwOnInvalidObject:true});
            exigir(doc.getPageCount() > 0, 'PDF sin páginas.');
            hash.update(bytes);
        } else {
            const image = sharp(file.buffer, {limitInputPixels: 25000000, failOn:'warning'});
            const meta = await image.metadata();
            exigir(meta.format === ext && !(meta.pages > 1), 'El formato real no coincide o la imagen es animada.');
            // Comparar píxeles sin nombre, metadatos ni compresión del contenedor.
            const {data,info} = await image.rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true});
            hash.update(info.width + 'x' + info.height + ':').update(data);
        }
    } catch (error) {
        if (error.estadoHttp) throw error;
        exigir(false, 'Comprobante dañado, protegido o demasiado grande. Usa una imagen de hasta 25 MP o un PDF legible.');
    }
    return hash.digest('hex');
}
module.exports = {huella};
