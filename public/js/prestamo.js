// Capital en céntimos y tasa en centésimas de punto porcentual.
// Redondear una sola vez antes de distribuir el resto entre las primeras cuotas.
function calcularPrestamo(capital, tasa, tipo, cuotas) {
    const c = BigInt(capital);
    const t = BigInt(Math.round(Number(tasa) * 100));
    const n = BigInt(cuotas);
    const base = 10000n;
    let numerador = c * (base + t * (tipo === 'simple_mensual' ? n : 1n));
    let denominador = base;
    if (tipo === 'compuesto' && t > 0n) {
        const factor = (base + t) ** n;
        numerador = c * n * t * factor;
        denominador = base * (factor - base ** n);
    }
    const total = Number((numerador + denominador / 2n) / denominador);
    const minimo = Math.floor(total / cuotas);
    const resto = total % cuotas;
    return {total, minimo, resto};
}
if (typeof module !== 'undefined') module.exports = calcularPrestamo;
