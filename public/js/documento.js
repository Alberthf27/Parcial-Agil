// Mismas reglas en el formulario y en Node. Los correlativos se guardan con ocho dígitos.
const Documento = {
    numerado(tipo) {
        return ['Factura Electrónica', 'Boleta de Venta', 'Recibo por Honorarios'].includes(tipo);
    },
    validar(tipo, ruc, serie, numero) {
        if (!this.numerado(tipo)) {
            if (serie != null || numero != null) return {error:'Este tipo de documento no usa serie y número.'};
            return {serie:null, numero:null};
        }
        if (typeof ruc !== 'string' || !/^(10|15|16|17|20)\d{9}$/.test(ruc)) {
            return {error:'Ingresa el RUC de 11 dígitos del emisor del comprobante.'};
        }
        const clave = typeof serie === 'string' ? serie.trim().toUpperCase() : '';
        const valor = typeof numero === 'string' ? numero.trim() : '';
        if (!/^[A-Z0-9]{4}$/.test(clave)) return {error:'La serie debe tener cuatro letras o dígitos.'};
        if (!/^\d{1,8}$/.test(valor) || Number(valor) === 0) {
            return {error:'El número debe tener entre 1 y 8 dígitos y ser mayor que cero.'};
        }
        return {serie:clave, numero:valor.padStart(8,'0')};
    },
    // El precio se convierte a céntimos antes de multiplicar por unidades.
    subtotal(cantidad, precio) {
        if (!/^[1-9]\d{0,8}$/.test(String(cantidad)) ||
            !/^\d{1,10}(\.\d{1,2})?$/.test(String(precio))) return null;
        const valor = Number(cantidad) * Math.round(Number(precio) * 100);
        return valor > 0 && valor <= 999999999999 ? valor : null;
    },
    etiqueta(item) {
        return item.serie ? item.serie + '-' + item.numero : '';
    }
};
if (typeof module !== 'undefined') module.exports = Documento;
