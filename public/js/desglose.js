// Cada formulario mantiene su propio desglose. Los importes se suman en céntimos.
window.Desglose = (() => {
    const dinero = valor => 'S/ ' + (valor / 100).toFixed(2);
    function editor(modo) {
        const contenedor = document.getElementById(modo+'-desglose');
        const categoria = document.getElementById(modo+'-categoria');
        const monto = document.getElementById(modo+'-monto');
        const agregar = contenedor.querySelector('button');
        const lista = contenedor.querySelector('.lineas');
        const ayuda = contenedor.querySelector('output');
        const aplicable = () => ['servicio','proveedores'].includes(categoria.value);
        const leer = () => Array.from(lista.children, fila => ({
            descripcion:fila.querySelector('.producto').value.trim(),
            cantidad:Number(fila.querySelector('.cantidad').value),
            precio:fila.querySelector('.precio').value.replace(',','.')
        }));

        function calcular() {
            const filas = leer();
            contenedor.hidden = !aplicable() && !filas.length;
            agregar.disabled = !aplicable() || filas.length >= 100;
            categoria.setCustomValidity(!aplicable() && filas.length ?
                'Retira los detalles para cambiar a esta categoría.' : '');
            monto.readOnly = filas.length > 0;
            if (!filas.length) {
                ayuda.textContent = 'Opcional · Si agregas detalles, el importe se calcula automáticamente.';
                return;
            }
            let suma = 0;
            let valido = true;
            filas.forEach((dato,i) => {
                const fila = lista.children[i];
                const parcial = Documento.subtotal(dato.cantidad,dato.precio);
                fila.querySelector('span').textContent = parcial === null ? '—' : dinero(parcial);
                suma += parcial || 0;
                const error = parcial === null || suma > 999999999999;
                fila.querySelector('.precio').setCustomValidity(error ? 'Revisa la cantidad y el precio. Usa hasta dos decimales y un total positivo dentro del límite.' : '');
                valido = valido && !error;
            });
            monto.value = valido ? (suma/100).toFixed(2) : '';
            ayuda.textContent = !aplicable() ? 'Retira los detalles para cambiar de categoría.' :
                valido ? 'Total del comprobante · '+dinero(suma) : 'Completa cantidades y precios para obtener el total.';
        }

        function nueva(dato = {}) {
            const fila = document.getElementById('linea-comprobante').content.firstElementChild.cloneNode(true);
            fila.querySelector('.producto').value = dato.descripcion || '';
            fila.querySelector('.cantidad').value = dato.cantidad ?? 1;
            fila.querySelector('.precio').value = dato.precio ?? '';
            fila.querySelector('button').onclick = () => {
                fila.remove();
                if (!lista.children.length) monto.value = '';
                calcular();
            };
            lista.append(fila);
            return fila;
        }
        agregar.onclick = () => {
            const fila = nueva();
            calcular();
            fila.querySelector('.producto').focus();
        };
        lista.oninput = calcular;
        categoria.addEventListener('change',calcular);
        return {leer, abrir(filas = []) {
            lista.replaceChildren();
            filas.forEach(nueva);
            calcular();
        }};
    }

    function mostrar(contenedor, filas = []) {
        contenedor.replaceChildren();
        if (!filas.length) return;
        const detalles = document.createElement('details');
        detalles.className = 'resumen-desglose';
        const titulo = document.createElement('summary');
        titulo.textContent = 'Detalle del comprobante ('+filas.length+')';
        detalles.append(titulo);
        for (const fila of filas) {
            const linea = document.createElement('div');
            linea.textContent = fila.descripcion + ' · ' + fila.cantidad + ' × ' +
                dinero(Math.round(fila.precio*100)) + ' = ' + dinero(Documento.subtotal(fila.cantidad,fila.precio));
            detalles.append(linea);
        }
        contenedor.append(detalles);
    }
    return {crear:editor('crear'),editar:editor('editar'),mostrar};
})();
