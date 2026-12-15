async function solicitar(url, opciones) {
    const res = await fetch(url, opciones);
    if (res.status === 401 && url !== '/api/auth/login') window.location.reload();
    return res;
}

// Los vencimientos se pueden planificar hasta 2035. Los pagos y reportes son históricos.
function configurarPeriodo(anio, mes, historico) {
    const hoy = horaLima();
    const limite = Number(hoy.slice(0,4));
    const previo = anio.value;
    anio.querySelectorAll('option:not([value="todos"])').forEach(o => o.remove());
    for (let y = 2020; y <= (historico ? limite : 2035); y++) anio.add(new Option(y,y));
    anio.value = previo === 'todos' ? previo : String(Math.min(Number(previo), historico ? limite : 2035));
    for (const opcion of mes.options) {
        opcion.disabled = historico && Number(anio.value) === limite && Number(opcion.value) > Number(hoy.slice(5,7));
    }
    if (mes.selectedOptions[0]?.disabled) mes.value = String(Number(hoy.slice(5,7)));
}

// api.js - Cliente HTTP para consumir los endpoints REST de Castillo Robles

// Función global utilitaria para formatear fechas a formato peruano DD-MM-AA
function formatFechaDDMMAA(isoStr) {
    if (!isoStr) return '—';
    const parts = String(isoStr).split('-');
    if (parts.length !== 3) return isoStr;
    const yy = parts[0].length === 4 ? parts[0].slice(-2) : parts[0];
    return `${parts[2]}-${parts[1]}-${yy}`;
}
window.formatFechaDDMMAA = formatFechaDDMMAA;

// Idempotencia de frontend: bloquea doble clic, muestra spinner y restaura siempre el botón
window.conCarga = async function conCarga(btn, textoCarga, fn) {
    if (btn) {
        if (btn.dataset.busy === '1') return;
        btn.dataset.busy = '1';
        btn.disabled = true;
        btn.classList.add('opacity-75', 'cursor-wait');
        btn.dataset.origHtml = btn.innerHTML;
        btn.innerHTML = `<span class="inline-flex items-center justify-center gap-2"><span class="btn-spinner" aria-hidden="true"></span><span>${textoCarga || 'Procesando...'}</span></span>`;
    }
    try {
        return await fn();
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.classList.remove('opacity-75', 'cursor-wait');
            if (btn.dataset.origHtml !== undefined) {
                btn.innerHTML = btn.dataset.origHtml;
                delete btn.dataset.origHtml;
            }
            delete btn.dataset.busy;
        }
    }
};

const API = {
    // 1. Autenticación
    login: async (username, password) => {
        const res = await solicitar('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        return await res.json();
    },

    // 2. Estado de la API y DB
    getStatus: async () => {
        try {
            const res = await solicitar('/api/status');
            return await res.json();
        } catch (e) {
            return { ok: false, motor_db: 'Desconectado' };
        }
    },

    // 3. Obligaciones
    getObligaciones: async (filtros = {}) => {
        const queryParams = new URLSearchParams();
        if (filtros.vista) queryParams.set('vista',filtros.vista);
        if (filtros.mes) queryParams.append('mes', filtros.mes);
        if (filtros.anio) queryParams.append('anio', filtros.anio);
        if (filtros.categoria && filtros.categoria !== 'todas') queryParams.append('categoria', filtros.categoria);
        if (filtros.estado && filtros.estado !== 'todos') queryParams.append('estado', filtros.estado);
        if (filtros.q && filtros.q.trim() !== '') queryParams.append('q', filtros.q.trim());

        const url = `/api/obligaciones?${queryParams.toString()}`;
        const res = await solicitar(url);
        return await res.json();
    },

    crearObligacion: async (datos) => {
        const res = await solicitar('/api/obligaciones', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(datos)
        });
        return await res.json();
    },

    importarObligaciones: async (registros) => {
        const res = await solicitar('/api/obligaciones/importar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ registros })
        });
        return await res.json();
    },

    pagarObligacion: async (id, formData) => {
        const res = await solicitar(`/api/obligaciones/${id}/pagar`, {
            method: 'POST',
            body: formData // multipart/form-data con archivo de voucher
        });
        return await res.json();
    },

    anularObligacion: async (id, motivo, revision) => {
        const res = await solicitar(`/api/obligaciones/${id}/anular`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ motivo, revision })
        });
        return await res.json();
    },

    editarObligacion: async (id, datos) => {
        const res = await solicitar(`/api/obligaciones/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(datos)
        });
        return await res.json();
    },

    // 4. Dashboard Gerencial
    getKpis: async (mes, anio) => {
        const queryParams = new URLSearchParams();
        if (mes) queryParams.append('mes', mes);
        if (anio) queryParams.append('anio', anio);

        const url = `/api/dashboard/kpis?${queryParams.toString()}`;
        const res = await solicitar(url);
        return await res.json();
    },

    getExportCsvUrl: (mes, anio) => {
        return `/api/dashboard/export/csv?mes=${mes || ''}&anio=${anio || ''}`;
    },

    // 5. Catálogo de Proveedores
    getProveedores: async ({ activo, q } = {}) => {
        const params = new URLSearchParams();
        if (activo === true) params.set('activo', 'true');
        if (q && q.trim()) params.set('q', q.trim());
        const qs = params.toString();
        const res = await solicitar('/api/proveedores' + (qs ? '?' + qs : ''));
        return await res.json();
    },

    getProveedor: async (id) => {
        const res = await solicitar(`/api/proveedores/${id}`);
        return await res.json();
    },

    crearProveedor: async (datos) => {
        const res = await solicitar('/api/proveedores', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(datos)
        });
        return await res.json();
    },

    actualizarProveedor: async (id, datos) => {
        const res = await solicitar(`/api/proveedores/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(datos)
        });
        return await res.json();
    },

    cambiarEstadoProveedor: async (id, activo) => {
        const res = await solicitar(`/api/proveedores/${id}/estado`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ activo: Boolean(activo) })
        });
        return await res.json();
    },

    consultarDocumento: async (numero) => {
        const limpio = String(numero || '').replace(/\D/g, '');
        const res = await solicitar(`/api/proveedores/consultar/${limpio}`);
        return await res.json();
    }
};
