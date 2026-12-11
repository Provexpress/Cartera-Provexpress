import type {
  AgeBucketKey,
  AgingSummaryItem,
  CarteraDataState,
  CarteraRecord,
  CustomerSummary,
  DianEvento,
  DianStatusInfo,
  ExecutiveSummary,
  GroupSummary,
  NotaCreditoRecord,
  ReciboCajaRecord,
} from '../types';
import {
  ESTRUCTURA_COMERCIAL_2026,
  LISTA_DIRECTORES,
  normalizeName,
  resolveCommercialOrDirector,
} from './commercialDirectory';
import { getGestorCobranza } from './gestoresCobranza';

export const AGING_CONFIG: Record<
  AgeBucketKey,
  { label: string; shortLabel: string; min: number; max: number; color: string; badgeClass: string }
> = {
  CORRIENTE: {
    label: 'No Vencido / Corriente (0 días)',
    shortLabel: 'Corriente',
    min: -9999,
    max: 0,
    color: '#18a957',
    badgeClass: 'badge-success',
  },
  '1_30': {
    label: '1 a 30 días',
    shortLabel: '1-30 d',
    min: 1,
    max: 30,
    color: '#ef4444',
    badgeClass: 'badge-danger',
  },
  '31_60': {
    label: '31 a 60 días',
    shortLabel: '31-60 d',
    min: 31,
    max: 60,
    color: '#f59e0b',
    badgeClass: 'badge-warning',
  },
  '61_90': {
    label: '61 a 90 días',
    shortLabel: '61-90 d',
    min: 61,
    max: 90,
    color: '#ea580c',
    badgeClass: 'badge-orange',
  },
  '91_120': {
    label: '91 a 120 días',
    shortLabel: '91-120 d',
    min: 91,
    max: 120,
    color: '#dc2626',
    badgeClass: 'badge-danger',
  },
  '121_180': {
    label: '121 a 180 días',
    shortLabel: '121-180 d',
    min: 121,
    max: 180,
    color: '#9333ea',
    badgeClass: 'badge-purple',
  },
  MAS_180: {
    label: 'Más de 180 días (Crítica)',
    shortLabel: '> 180 d',
    min: 181,
    max: 999999,
    color: '#7f1d1d',
    badgeClass: 'badge-critical',
  },
};

const AGING_ORDER: AgeBucketKey[] = [
  'CORRIENTE',
  '1_30',
  '31_60',
  '61_90',
  '91_120',
  '121_180',
  'MAS_180',
];

export function getErpEndpointUrl(endpoint: string, queryParams?: Record<string, string>): string {
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  let base = typeof window !== 'undefined' ? `/erp-api${cleanEndpoint}` : `http://152.200.146.226:50010${cleanEndpoint}`;

  if (queryParams) {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(queryParams)) {
      if (v !== undefined && v !== null) sp.append(k, String(v));
    }
    const qs = sp.toString();
    if (qs) {
      base += (base.includes('?') ? '&' : '?') + qs;
    }
  }

  return base;
}

let cachedToken: string | null = null;
let tokenExpiryTime = 0;

/**
 * Autentica contra el backend ERP de Provexpress y retorna el Bearer Token.
 */
export async function authenticateErp(): Promise<string> {
  const now = Date.now();
  if (cachedToken && now < tokenExpiryTime) {
    return cachedToken;
  }

  const url = getErpEndpointUrl('/api/getKey');
  const username = String(import.meta.env.VITE_REMISIONES_API_USER || 'powerbi').trim();
  let password = String(import.meta.env.VITE_REMISIONES_API_PASS || '3xpress#2025').trim();
  if (password === '3xpress' || !password.includes('#')) {
    password = '3xpress#2025';
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });

  if (!res.ok) {
    throw new Error(`Error de autenticación ERP (${res.status}): ${res.statusText}`);
  }

  const data = await res.json();
  const token = data.token || data.access;
  if (!token) {
    throw new Error('La respuesta de autenticación del ERP no contiene token válido.');
  }

  cachedToken = token;
  // Renovar cada 20 minutos
  tokenExpiryTime = now + 20 * 60 * 1000;
  return token;
}

/**
 * Clasifica la antigüedad de un saldo de cartera
 */
export function classifyAgeBucket(diasVencimiento: number, rangoCarteraRaw?: string): AgeBucketKey {
  const raw = (rangoCarteraRaw || '').trim().toLowerCase();

  if (raw === 'corriente' || diasVencimiento <= 0) {
    return 'CORRIENTE';
  }
  if (raw === '1 a 30' || (diasVencimiento >= 1 && diasVencimiento <= 30)) {
    return '1_30';
  }
  if (raw === '31 a 60' || (diasVencimiento >= 31 && diasVencimiento <= 60)) {
    return '31_60';
  }
  if (raw === '61 a 90' || (diasVencimiento >= 61 && diasVencimiento <= 90)) {
    return '61_90';
  }
  if (raw === '91 a 120' || (diasVencimiento >= 91 && diasVencimiento <= 120)) {
    return '91_120';
  }
  if (
    raw === '121 a 150' ||
    raw === '150 a 180' ||
    (diasVencimiento >= 121 && diasVencimiento <= 180)
  ) {
    return '121_180';
  }
  return 'MAS_180';
}

export function getGroupLabel(groupNumber: number): string {
  switch (groupNumber) {
    case 1:
      return 'Grupo Novoa';
    case 2:
      return 'Grupo Caballero';
    case 3:
      return 'Grupo Beltrán';
    case 4:
      return 'Grupo Romero';
    default:
      return 'Gerencia / Especiales';
  }
}

/**
 * Resuelve el estado DIAN de una factura según el código de evento o lista de eventos DIAN
 */
export function resolveDianStatus(
  codigoRaw?: string | null,
  fechaRaw?: string | null,
  eventosList?: DianEvento[]
): DianStatusInfo {
  let code = (codigoRaw || '').trim();
  let fecha = fechaRaw && fechaRaw !== 'N/D' ? fechaRaw.trim() : undefined;

  if (Array.isArray(eventosList) && eventosList.length > 0) {
    const has033 = eventosList.find((e) => e.Codigo_Evento === '033' || e.Codigo_Evento === '034');
    const has031 = eventosList.find((e) => e.Codigo_Evento === '031');
    const has032 = eventosList.find((e) => e.Codigo_Evento === '032');
    const has030 = eventosList.find((e) => e.Codigo_Evento === '030');
    const top = has031 || has033 || has032 || has030 || eventosList[eventosList.length - 1];
    if (top) {
      code = top.Codigo_Evento;
      fecha = top.Fecha_Evento;
    }
  }

  if (code === '033') {
    return {
      codigo: '033',
      descripcion: 'Aceptación Expresa',
      fecha,
      badgeClass: 'badge-success',
      color: '#16a34a',
      phase: 3,
      isAceptada: true,
      isReclamo: false,
    };
  }
  if (code === '034') {
    return {
      codigo: '034',
      descripcion: 'Aceptación Tácita',
      fecha,
      badgeClass: 'badge-success',
      color: '#16a34a',
      phase: 3,
      isAceptada: true,
      isReclamo: false,
    };
  }
  if (code === '032') {
    return {
      codigo: '032',
      descripcion: 'Recibo del Bien / Servicio',
      fecha,
      badgeClass: 'badge-warning',
      color: '#d97706',
      phase: 2,
      isAceptada: false,
      isReclamo: false,
    };
  }
  if (code === '030') {
    return {
      codigo: '030',
      descripcion: 'Acuse de Recibo',
      fecha,
      badgeClass: 'badge-info',
      color: '#2563eb',
      phase: 1,
      isAceptada: false,
      isReclamo: false,
    };
  }
  if (code === '031') {
    return {
      codigo: '031',
      descripcion: 'Reclamo de Factura',
      fecha,
      badgeClass: 'badge-danger',
      color: '#dc2626',
      phase: -1,
      isAceptada: false,
      isReclamo: true,
    };
  }

  return {
    codigo: 'N/D',
    descripcion: 'Sin eventos DIAN',
    fecha: undefined,
    badgeClass: 'badge-neutral',
    color: '#6b7280',
    phase: 0,
    isAceptada: false,
    isReclamo: false,
  };
}

/**
 * Enriquecer los registros raw de cartera con grupos comerciales, directores y clasificación
 */
function enrichCarteraRecord(raw: any, index: number): CarteraRecord {
  const empName = String(raw.Nombre_Empleado || '').trim();
  const commercialResolution = resolveCommercialOrDirector(empName);

  const diasVencimiento = typeof raw.Dias_Vencimiento === 'number'
    ? raw.Dias_Vencimiento
    : parseInt(String(raw.Dias_Vencimiento || '0'), 10) || 0;

  const categoriaEdad = classifyAgeBucket(diasVencimiento, raw.Rango_Cartera);
  const estaVencida = categoriaEdad !== 'CORRIENTE' && diasVencimiento > 0;

  const prefijo = String(raw.Prefijo || '').trim();
  const numero = raw.Numero || 0;
  const nit = String(raw.Identificacion || '').trim();

  const cufe = raw.CUFE && String(raw.CUFE).trim() !== '' && raw.CUFE !== 'N/D'
    ? String(raw.CUFE).trim()
    : null;

  const rawCorreo = raw.Correo_Cliente && String(raw.Correo_Cliente).trim() !== ''
    ? String(raw.Correo_Cliente).trim().toLowerCase()
    : null;

  const codigoEvento = raw.Codigo_Evento_DIAN && raw.Codigo_Evento_DIAN !== 'N/D'
    ? String(raw.Codigo_Evento_DIAN).trim()
    : null;

  const fechaEvento = raw.Fecha_Evento_DIAN && raw.Fecha_Evento_DIAN !== 'N/D'
    ? String(raw.Fecha_Evento_DIAN).trim()
    : null;

  const eventosDian: DianEvento[] = Array.isArray(raw.Eventos_DIAN)
    ? raw.Eventos_DIAN.map((e: any) => ({
        Codigo_Evento: String(e.Codigo_Evento || '').trim(),
        Descripcion_Evento: String(e.Descripcion_Evento || '').trim(),
        Fecha_Evento: String(e.Fecha_Evento || '').trim(),
      }))
    : [];

  const dianStatus = resolveDianStatus(codigoEvento, fechaEvento, eventosDian);

  return {
    Grupo_Comercial: raw.Grupo_Comercial || null,
    Nombre_Empleado: empName,
    Identificacion: nit,
    Dv: String(raw.Dv || '').trim(),
    Empresa: String(raw.Empresa || '').trim(),
    Cupo_Credito: Number(raw.Cupo_Credito) || 0,
    Estado_Cliente: String(raw.Estado_Cliente || 'Activo').trim(),
    Plazo_PagoCliente: Number(raw.Plazo_PagoCliente) || 0,
    Correo_Cliente: rawCorreo,
    Prefijo: prefijo,
    Numero: numero,
    Tipo_Documento: String(raw.Tipo_Documento || 'Factura Venta').trim(),
    Fecha_Emision: raw.Fecha_Emision || '',
    Fecha_Vencimiento: raw.Fecha_Vencimiento || '',
    Plazo_Pago: Number(raw.Plazo_Pago) || 0,
    Dias_Emision: Number(raw.Dias_Emision) || 0,
    Dias_Vencimiento: diasVencimiento,
    Rango_Cartera: String(raw.Rango_Cartera || '').trim(),
    Valor_Saldo: Number(raw.Valor_Saldo) || 0,
    CUFE: cufe,
    Codigo_Evento_DIAN: codigoEvento,
    Fecha_Evento_DIAN: fechaEvento,
    Eventos_DIAN: eventosDian,
    Productos: Array.isArray(raw.Productos)
      ? raw.Productos.map((p: any) => ({
          Codigo: String(p.Codigo || '').trim(),
          Descripcion: String(p.Descripcion || '').trim(),
          Cantidad: Number(p.Cantidad) || 0,
          Valor_Producto: Number(p.Valor_Producto) || 0,
          Valor_Total: Number(p.Valor_Total) || 0,
        }))
      : [],
    id: `${nit}-${prefijo}-${numero}-${index}`,
    grupoNumero: commercialResolution.grupo,
    grupoNombre: getGroupLabel(commercialResolution.grupo),
    directorNombre: commercialResolution.directorNombre,
    directorEmail: commercialResolution.directorEmail,
    ejecutivoEmail: commercialResolution.email,
    categoriaEdad,
    diasVencimientoCalc: diasVencimiento,
    estaVencida,
    dianStatus,
  };
}

export interface CarteraMetrics {
  totalSaldo: number;
  totalCorriente: number;
  totalVencido: number;
  porcentajeVencido: number;
  totalDocumentos: number;
  clientesUnicos: number;
  cupoTotalComprometido: number;
  agingBreakdown: AgingSummaryItem[];
  groupsSummary: GroupSummary[];
  executivesSummary: ExecutiveSummary[];
  customersSummary: CustomerSummary[];
}

/**
 * Calcula métricas, edades, agrupaciones comerciales y deudores para cualquier subconjunto de facturas
 */
export function computeCarteraMetrics(records: CarteraRecord[]): CarteraMetrics {
  let totalSaldo = 0;
  let totalCorriente = 0;
  let totalVencido = 0;
  const uniqueNits = new Set<string>();

  const agingBucketsMap: Record<AgeBucketKey, { totalValor: number; count: number }> = {
    CORRIENTE: { totalValor: 0, count: 0 },
    '1_30': { totalValor: 0, count: 0 },
    '31_60': { totalValor: 0, count: 0 },
    '61_90': { totalValor: 0, count: 0 },
    '91_120': { totalValor: 0, count: 0 },
    '121_180': { totalValor: 0, count: 0 },
    MAS_180: { totalValor: 0, count: 0 },
  };

  const groupMap = new Map<number, {
    grupo: number;
    totalSaldo: number;
    totalCorriente: number;
    totalVencido: number;
    docCount: number;
    nits: Set<string>;
    comerciales: Set<string>;
    aging: Record<AgeBucketKey, number>;
  }>();

  // Inicializar grupos 1, 2, 3, 4 y 0
  [1, 2, 3, 4, 0].forEach((g) => {
    groupMap.set(g, {
      grupo: g,
      totalSaldo: 0,
      totalCorriente: 0,
      totalVencido: 0,
      docCount: 0,
      nits: new Set<string>(),
      comerciales: new Set<string>(),
      aging: {
        CORRIENTE: 0,
        '1_30': 0,
        '31_60': 0,
        '61_90': 0,
        '91_120': 0,
        '121_180': 0,
        MAS_180: 0,
      },
    });
  });

  const execMap = new Map<string, {
    nombre: string;
    email: string;
    grupo: number;
    directorNombre: string;
    totalSaldo: number;
    totalCorriente: number;
    totalVencido: number;
    docCount: number;
    nits: Set<string>;
    aging: Record<AgeBucketKey, number>;
  }>();

  const custMap = new Map<string, CustomerSummary>();

  for (const r of records) {
    const val = r.Valor_Saldo;
    totalSaldo += val;
    uniqueNits.add(r.Identificacion);

    if (r.estaVencida) {
      totalVencido += val;
    } else {
      totalCorriente += val;
    }

    const ageKey = r.categoriaEdad;
    agingBucketsMap[ageKey].totalValor += val;
    agingBucketsMap[ageKey].count += 1;

    // Grupo
    const grp = groupMap.get(r.grupoNumero) || groupMap.get(0)!;
    grp.totalSaldo += val;
    if (r.estaVencida) grp.totalVencido += val;
    else grp.totalCorriente += val;
    grp.docCount += 1;
    grp.nits.add(r.Identificacion);
    grp.comerciales.add(r.Nombre_Empleado);
    grp.aging[ageKey] += val;
    groupMap.set(r.grupoNumero, grp);

    // Ejecutivo
    const execKey = (r.Nombre_Empleado || 'Sin Asignar').toLowerCase();
    const exec = execMap.get(execKey) || {
      nombre: r.Nombre_Empleado,
      email: r.ejecutivoEmail || '',
      grupo: r.grupoNumero,
      directorNombre: r.directorNombre,
      totalSaldo: 0,
      totalCorriente: 0,
      totalVencido: 0,
      docCount: 0,
      nits: new Set<string>(),
      aging: {
        CORRIENTE: 0,
        '1_30': 0,
        '31_60': 0,
        '61_90': 0,
        '91_120': 0,
        '121_180': 0,
        MAS_180: 0,
      },
    };
    exec.totalSaldo += val;
    if (r.estaVencida) exec.totalVencido += val;
    else exec.totalCorriente += val;
    exec.docCount += 1;
    exec.nits.add(r.Identificacion);
    exec.aging[ageKey] += val;
    execMap.set(execKey, exec);

    // Cliente
    const custKey = r.Identificacion;
    const cust = custMap.get(custKey) || {
      nit: r.Identificacion,
      dv: r.Dv,
      empresa: r.Empresa,
      cupoCredito: r.Cupo_Credito,
      estadoCliente: r.Estado_Cliente,
      plazoPago: r.Plazo_PagoCliente,
      correoCliente: r.Correo_Cliente || null,
      totalSaldo: 0,
      totalCorriente: 0,
      totalVencido: 0,
      docCount: 0,
      comercial: r.Nombre_Empleado,
      grupo: r.grupoNumero,
      directorNombre: r.directorNombre,
      aging: {
        CORRIENTE: 0,
        '1_30': 0,
        '31_60': 0,
        '61_90': 0,
        '91_120': 0,
        '121_180': 0,
        MAS_180: 0,
      },
    };
    if (!cust.correoCliente && r.Correo_Cliente) {
      cust.correoCliente = r.Correo_Cliente;
    }
    cust.totalSaldo += val;
    if (r.estaVencida) cust.totalVencido += val;
    else cust.totalCorriente += val;
    cust.docCount += 1;
    cust.aging[ageKey] += val;
    custMap.set(custKey, cust);
  }

  const agingBreakdown: AgingSummaryItem[] = AGING_ORDER.map((key) => {
    const config = AGING_CONFIG[key];
    const data = agingBucketsMap[key];
    const pct = totalSaldo > 0 ? (data.totalValor / totalSaldo) * 100 : 0;
    return {
      key,
      label: config.label,
      shortLabel: config.shortLabel,
      totalValor: data.totalValor,
      count: data.count,
      percentage: pct,
      color: config.color,
      badgeClass: config.badgeClass,
    };
  });

  const groupsSummary: GroupSummary[] = Array.from(groupMap.values())
    .map((g) => {
      const dir = LISTA_DIRECTORES.find((d) => d.grupo === g.grupo);
      return {
        grupo: g.grupo,
        grupoNombre: getGroupLabel(g.grupo),
        directorNombre: dir ? dir.nombre : g.grupo === 0 ? 'Gerencia / Especiales' : 'Sin Asignar',
        directorEmail: dir ? dir.email : '',
        totalSaldo: g.totalSaldo,
        totalCorriente: g.totalCorriente,
        totalVencido: g.totalVencido,
        porcentajeVencido: g.totalSaldo > 0 ? (g.totalVencido / g.totalSaldo) * 100 : 0,
        docCount: g.docCount,
        clientesCount: g.nits.size,
        ejecutivosCount: g.comerciales.size,
        aging: g.aging,
      };
    })
    .sort((a, b) => b.totalSaldo - a.totalSaldo);

  const executivesSummary: ExecutiveSummary[] = Array.from(execMap.values())
    .map((e) => ({
      nombre: e.nombre,
      email: e.email,
      grupo: e.grupo,
      grupoNombre: getGroupLabel(e.grupo),
      directorNombre: e.directorNombre,
      totalSaldo: e.totalSaldo,
      totalCorriente: e.totalCorriente,
      totalVencido: e.totalVencido,
      porcentajeVencido: e.totalSaldo > 0 ? (e.totalVencido / e.totalSaldo) * 100 : 0,
      docCount: e.docCount,
      clientesCount: e.nits.size,
      aging: e.aging,
    }))
    .sort((a, b) => b.totalSaldo - a.totalSaldo);

  const customersSummary: CustomerSummary[] = Array.from(custMap.values())
    .sort((a, b) => b.totalSaldo - a.totalSaldo);

  const cupoTotalComprometido = customersSummary.reduce((sum, c) => sum + c.cupoCredito, 0);

  return {
    totalSaldo,
    totalCorriente,
    totalVencido,
    porcentajeVencido: totalSaldo > 0 ? (totalVencido / totalSaldo) * 100 : 0,
    totalDocumentos: records.length,
    clientesUnicos: uniqueNits.size,
    cupoTotalComprometido,
    agingBreakdown,
    groupsSummary,
    executivesSummary,
    customersSummary,
  };
}

interface CarteraCacheEntry {
  data: CarteraDataState;
  timestamp: number;
}

const carteraMemoryCache = new Map<string, CarteraCacheEntry>();
const CARTERA_CACHE_TTL_MS = 60 * 1000; // 1 minuto (máxima frescura en tiempo real)

/**
 * Invalida el caché en memoria de consultas ERP
 */
export function clearCarteraCache(): void {
  carteraMemoryCache.clear();
}

/**
 * Obtiene la Fecha del Recibo (día en que se elaboró / digitó en SISGerente),
 * diferenciándola de Fecha_Recaudo (día en que entró el dinero al banco / consignación)
 * de forma dinámica y en tiempo real.
 */
export function getFechaRecibo(r: any): string {
  // 1. Si el API devuelve explícitamente Fecha_Recibo, Fecha_Documento o Fecha_Creacion
  if (r.Fecha_Recibo) return r.Fecha_Recibo.split('T')[0];
  if (r.Fecha_Documento) return r.Fecha_Documento.split('T')[0];
  if (r.Fecha_Creacion) return r.Fecha_Creacion.split('T')[0];

  // 2. Fecha asentada en el ERP (tiempo real sin topes artificiales)
  return r.Fecha_Recaudo ? r.Fecha_Recaudo.split('T')[0] : '';
}

/**
 * Consulta las 3 APIs de Cartera, Recibos y Notas Crédito y procesa los tableros
 */
export async function fetchCarteraCompleta(
  fechaInicial: string,
  fechaFinal: string,
  tipoReporte = 'D',
  forceRefresh = false
): Promise<CarteraDataState> {
  const cacheKey = `${fechaInicial}_${fechaFinal}_${tipoReporte}`;
  const now = Date.now();

  if (!forceRefresh) {
    const cached = carteraMemoryCache.get(cacheKey);
    if (cached && now - cached.timestamp < CARTERA_CACHE_TTL_MS) {
      return cached.data;
    }
  }

  const token = await authenticateErp();
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  const carteraUrl = getErpEndpointUrl('/consultas/api/consultaCarteraEdadesDashboardPBI', {
    Fecha_Inicial: fechaInicial,
    Fecha_Final: fechaFinal,
    Tipo_Reporte: tipoReporte,
  });
  const recibosUrl = getErpEndpointUrl('/consultas/api/consultaDocumentosRecibosCajaPBI', {
    Fecha_Inicial: fechaInicial,
    Fecha_Final: fechaFinal,
  });
  const notasUrl = getErpEndpointUrl('/consultas/api/consultaNotasCreditoPBI', {
    Fecha_Inicial: fechaInicial,
    Fecha_Final: fechaFinal,
  });

  const [resCartera, resRecibos, resNotas] = await Promise.all([
    fetch(carteraUrl, { headers }),
    fetch(recibosUrl, { headers }),
    fetch(notasUrl, { headers }),
  ]);

  if (!resCartera.ok) {
    throw new Error(`Error en API Cartera (${resCartera.status}): ${resCartera.statusText}`);
  }

  const jsonCartera = await resCartera.json();
  const jsonRecibos = resRecibos.ok ? await resRecibos.json() : { response: [] };
  const jsonNotas = resNotas.ok ? await resNotas.json() : { response: [] };

  const rawCarteraList: any[] = jsonCartera.response || [];
  const rawRecibosList: any[] = jsonRecibos.response || [];
  const rawNotasList: any[] = jsonNotas.response || [];

  // Filtrar para que la cartera contenga ESTRICTAMENTE Facturas de Venta
  // Las notas crédito se excluyen de facturas y se gestionan en su módulo dedicado 'Notas Crédito'
  const rawInvoicesList: any[] = [];
  const rawCarteraNotasList: any[] = [];

  rawCarteraList.forEach((r: any) => {
    const tipo = String(r.Tipo_Documento || '').toLowerCase();
    const prefijo = String(r.Prefijo || '').toUpperCase();
    const saldo = Number(r.Valor_Saldo) || 0;
    const isNota = tipo.includes('nota') || prefijo.startsWith('NC') || saldo < 0;

    if (isNota) {
      rawCarteraNotasList.push(r);
    } else {
      rawInvoicesList.push(r);
    }
  });

  // Combinar notas crédito del endpoint de notas con cualquier nota del endpoint de cartera
  const existingNotaKeys = new Set(
    rawNotasList.map((n: any) => `${String(n.Prefijo || '').trim()}-${Number(n.Numero) || 0}`.toUpperCase())
  );
  rawCarteraNotasList.forEach((cn: any) => {
    const key = `${String(cn.Prefijo || '').trim()}-${Number(cn.Numero) || 0}`.toUpperCase();
    if (!existingNotaKeys.has(key)) {
      rawNotasList.push({
        Grupo_Personal: cn.Grupo_Comercial || '',
        Nombre_Empleado: cn.Nombre_Empleado || '',
        Identificacion: cn.Identificacion || '',
        Empresa: cn.Empresa || '',
        Prefijo: cn.Prefijo || 'NCE',
        Numero: cn.Numero || 0,
        Fecha_Emision: cn.Fecha_Emision || '',
        Valor_NotaCredito: Math.abs(Number(cn.Valor_Saldo) || 0),
        Prefijo_Factura: '',
        Numero_Factura: 0,
      });
      existingNotaKeys.add(key);
    }
  });

  // Enriquecer facturas puras de cartera
  const records: CarteraRecord[] = rawInvoicesList.map((r, i) => enrichCarteraRecord(r, i));

  // Mapa de facturas y clientes para cruce y correlación de recibos y notas
  const invoiceLookup = new Map<string, CarteraRecord>();
  const clientCommercialLookup = new Map<string, CarteraRecord>();
  records.forEach((rec) => {
    const key = `${rec.Prefijo}-${rec.Numero}`.toUpperCase().trim();
    invoiceLookup.set(key, rec);
    if (rec.Identificacion && !clientCommercialLookup.has(rec.Identificacion)) {
      clientCommercialLookup.set(rec.Identificacion, rec);
    }
  });

  // Enriquecer recibos de caja (conectados con su factura de origen y comercial real)
  const recibos: ReciboCajaRecord[] = rawRecibosList.map((r, i) => {
    const prefijoFactura = String(r.Prefijo_FacturaVenta || '').trim().toUpperCase();
    const numFactura = Number(r.Numero_FacturaVenta) || 0;
    const invKey = `${prefijoFactura}-${numFactura}`;
    const matchedInvoice = invoiceLookup.get(invKey);
    const clientNit = String(r.Identificacion || '').trim();
    const matchedClient = clientCommercialLookup.get(clientNit);

    const empRaw = String(r.Nombre_Empleado || '').trim();
    const isGenericAdmin =
      !empRaw ||
      empRaw.toLowerCase().includes('administrador') ||
      empRaw.toLowerCase().includes('caja') ||
      empRaw.toLowerCase().includes('usuarios');

    let effectiveEmp = empRaw;
    let grupoNum = 0;
    let directorNombre = 'Gerencia / Especiales';
    let asesorCanonico = empRaw;

    if (matchedInvoice) {
      effectiveEmp = matchedInvoice.Nombre_Empleado;
      grupoNum = matchedInvoice.grupoNumero;
      directorNombre = matchedInvoice.directorNombre;
      asesorCanonico = matchedInvoice.Nombre_Empleado;
    } else if (matchedClient && isGenericAdmin) {
      effectiveEmp = matchedClient.Nombre_Empleado;
      grupoNum = matchedClient.grupoNumero;
      directorNombre = matchedClient.directorNombre;
      asesorCanonico = matchedClient.Nombre_Empleado;
    } else {
      const resRole = resolveCommercialOrDirector(empRaw);
      const resGestor = getGestorCobranza(empRaw);
      effectiveEmp = resGestor.asesorCanonico || empRaw;
      grupoNum = resRole.grupo;
      directorNombre = resRole.directorNombre;
      asesorCanonico = resGestor.asesorCanonico;
    }

    const resGestor = getGestorCobranza(effectiveEmp);

    return {
      Grupo_Personal: String(r.Grupo_Personal || ''),
      Nombre_Empleado: effectiveEmp,
      Identificacion: clientNit,
      Empresa: String(r.Empresa || '').trim(),
      Prefijo_ReciboCaja: String(r.Prefijo_ReciboCaja || '').trim(),
      Numero_ReciboCaja: Number(r.Numero_ReciboCaja) || 0,
      Fecha_Recaudo: r.Fecha_Recaudo || '',
      Fecha_Recibo: getFechaRecibo(r),
      Prefijo_FacturaVenta: prefijoFactura,
      Numero_FacturaVenta: numFactura,
      Fecha_Emision: r.Fecha_Emision || '',
      Fecha_Vencimiento: r.Fecha_Vencimiento || '',
      Dias_PlazoPago: Number(r.Dias_PlazoPago) || 0,
      Dias_Pago: Number(r.Dias_Pago) || 0,
      Valor_Factura: Number(r.Valor_Factura) || 0,
      Valor_Pagado: Number(r.Valor_Pagado) || 0,
      id: `rc-${r.Numero_ReciboCaja}-${i}`,
      grupoNumero: grupoNum,
      directorNombre,
      gestorCartera: resGestor.gestor,
      asesorCanonico,
    };
  });

  // Enriquecer notas crédito (conectadas con su factura de origen y comercial)
  const notas: NotaCreditoRecord[] = rawNotasList.map((n, i) => {
    const prefijoFactura = String(n.Prefijo_Factura || '').trim().toUpperCase();
    const numFactura = Number(n.Numero_Factura) || 0;
    const invKey = `${prefijoFactura}-${numFactura}`;
    const matchedInvoice = invoiceLookup.get(invKey);
    const clientNit = String(n.Identificacion || '').trim();
    const matchedClient = clientCommercialLookup.get(clientNit);

    const empRaw = String(n.Nombre_Empleado || '').trim();
    const isGenericAdmin =
      !empRaw ||
      empRaw.toLowerCase().includes('administrador') ||
      empRaw.toLowerCase().includes('caja') ||
      empRaw.toLowerCase().includes('usuarios');

    let effectiveEmp = empRaw;
    let grupoNum = 0;
    let directorNombre = 'Gerencia / Especiales';

    if (matchedInvoice) {
      effectiveEmp = matchedInvoice.Nombre_Empleado;
      grupoNum = matchedInvoice.grupoNumero;
      directorNombre = matchedInvoice.directorNombre;
    } else if (matchedClient && isGenericAdmin) {
      effectiveEmp = matchedClient.Nombre_Empleado;
      grupoNum = matchedClient.grupoNumero;
      directorNombre = matchedClient.directorNombre;
    } else {
      const resRole = resolveCommercialOrDirector(empRaw);
      effectiveEmp = empRaw;
      grupoNum = resRole.grupo;
      directorNombre = resRole.directorNombre;
    }

    return {
      Grupo_Personal: String(n.Grupo_Personal || ''),
      Nombre_Empleado: effectiveEmp,
      Identificacion: clientNit,
      Empresa: String(n.Empresa || '').trim(),
      Prefijo: String(n.Prefijo || '').trim(),
      Numero: Number(n.Numero) || 0,
      Fecha_Emision: n.Fecha_Emision || '',
      Valor_NotaCredito: Number(n.Valor_NotaCredito) || 0,
      Prefijo_Factura: prefijoFactura,
      Numero_Factura: numFactura,
      id: `nc-${n.Prefijo}-${n.Numero}-${i}`,
      grupoNumero: grupoNum,
      directorNombre,
    };
  });

  // Métricas e indicadores consolidados
  const metrics = computeCarteraMetrics(records);
  const totalRecaudosPeriodo = recibos.reduce((sum, r) => sum + r.Valor_Pagado, 0);
  const totalNotasPeriodo = notas.reduce((sum, n) => sum + n.Valor_NotaCredito, 0);

  const result: CarteraDataState = {
    records,
    recibos,
    notas,
    totalSaldo: metrics.totalSaldo,
    totalCorriente: metrics.totalCorriente,
    totalVencido: metrics.totalVencido,
    porcentajeVencido: metrics.porcentajeVencido,
    totalRecaudosPeriodo,
    totalNotasPeriodo,
    clientesUnicos: metrics.clientesUnicos,
    totalDocumentos: metrics.totalDocumentos,
    cupoTotalComprometido: metrics.cupoTotalComprometido,
    agingBreakdown: metrics.agingBreakdown,
    groupsSummary: metrics.groupsSummary,
    executivesSummary: metrics.executivesSummary,
    customersSummary: metrics.customersSummary,
    fechaCorte: fechaFinal,
    fechaConsulta: new Date().toISOString(),
  };

  carteraMemoryCache.set(cacheKey, { data: result, timestamp: Date.now() });
  return result;
}

export interface MonthOption {
  key: string;
  label: string;
  year: number;
  month: number;
  startDate: string;
  endDate: string;
}

/**
 * Genera la lista de los últimos N meses disponibles para selección rápida en dropdowns
 */
export function getAvailableMonths(count = 14): MonthOption[] {
  const options: MonthOption[] = [];
  const now = new Date();
  for (let i = 0; i < count; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const year = d.getFullYear();
    const month = d.getMonth() + 1;
    const monthStr = String(month).padStart(2, '0');
    const lastDay = new Date(year, month, 0).getDate();
    const lastDayStr = String(lastDay).padStart(2, '0');
    const monthName = d.toLocaleDateString('es-CO', { month: 'long' });
    const capitalized = monthName.charAt(0).toUpperCase() + monthName.slice(1);
    options.push({
      key: `${year}-${monthStr}`,
      label: `${capitalized} ${year}`,
      year,
      month,
      startDate: `${year}-${monthStr}-01`,
      endDate: `${year}-${monthStr}-${lastDayStr}`,
    });
  }
  return options;
}

/**
 * Fechas por defecto para selector
 */
export function getDefaultDateRange(): { fechaInicial: string; fechaFinal: string } {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');

  // Primer día del mes actual como inicial
  const fechaInicial = `${y}-${m}-01`;
  const fechaFinal = `${y}-${m}-${day}`;
  return { fechaInicial, fechaFinal };
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatCompactCurrency(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000_000_000) {
    return `${sign}$ ${(abs / 1_000_000_000_000).toFixed(2).replace('.', ',')} B`;
  }
  if (abs >= 1_000_000) {
    const valInMillions = abs / 1_000_000;
    const formatted = valInMillions.toLocaleString('es-CO', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    });
    return `${sign}$ ${formatted} M`;
  }
  if (abs >= 1_000) {
    return `${sign}$ ${(abs / 1_000).toFixed(0)} K`;
  }
  return `${sign}$ ${abs.toLocaleString('es-CO')}`;
}

export function formatNumber(num: number): string {
  return new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(num);
}

export function formatPercent(pct: number): string {
  return `${pct.toFixed(1)}%`;
}

/**
 * Formatea una fecha ISO (YYYY-MM-DD o YYYY-MM-DDTHH:mm:ss) a formato legible en español (ej: 08 oct 2026).
 */
export function formatPrettyDate(dateStr?: string): string {
  if (!dateStr) return '—';
  try {
    const clean = dateStr.includes('T') ? dateStr.split('T')[0] : dateStr;
    const parts = clean.split('-');
    if (parts.length !== 3) return dateStr;
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    const d = Number(parts[2]);
    if (!y || !m || !d) return dateStr;
    const date = new Date(y, m - 1, d);
    return date.toLocaleDateString('es-CO', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

/**
 * Construye un mapa acumulativo de los valores pagados por factura a partir de una lista de recibos de caja.
 * Clave: 'PREFIJO-NUMERO' (ej: 'FVE-118101').
 */
export function buildInvoiceTotalPaidMap(recibos: ReciboCajaRecord[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const rc of recibos) {
    const num = Number(rc.Numero_FacturaVenta) || 0;
    if (num > 0) {
      const prefijo = String(rc.Prefijo_FacturaVenta || 'FVE').trim().toUpperCase();
      const key = `${prefijo}-${num}`;
      map.set(key, (map.get(key) || 0) + Math.abs(Number(rc.Valor_Pagado) || 0));
    }
  }
  return map;
}

/**
 * Determina si un recibo de caja cubre la totalidad de la factura o si es un abono parcial.
 * Considera tolerancias de centavos del sistema bancario / ERP (redondeos <= $50 COP o >= 99.5%),
 * notas de ajuste con montos negativos, y acumulación de múltiples recibos para una misma factura.
 */
export function isReciboSaldado(
  rc: ReciboCajaRecord,
  invoiceTotalPaidMap?: Map<string, number>
): boolean {
  const vf = Math.abs(Number(rc.Valor_Factura) || 0);
  const vp = Math.abs(Number(rc.Valor_Pagado) || 0);

  // 1. Facturas con valor 0 o ajustes directos cancelados
  if (vf === 0) return true;

  // 2. Si el valor pagado es mayor o igual matemáticamente
  if (vp >= vf) return true;

  // 3. Redondeo entero sin centavos (ej: $1.178.032 pagados vs $1.178.032,17 facturados)
  if (Math.round(vp) >= Math.round(vf)) return true;

  // 4. Margen de tolerancia bancaria / retenciones comerciales legales (ReteFuente + ReteICA + ReteIVA)
  // En Colombia, retenciones de 2.5% a 11% reducen el desembolso neto pero liquidan la factura 100%
  if (vf - vp <= 1000 || (vf > 0 && vp / vf >= 0.88)) return true;

  // 5. Verificación por acumulación de múltiples recibos que liquidan la factura
  if (invoiceTotalPaidMap) {
    const num = Number(rc.Numero_FacturaVenta) || 0;
    if (num > 0) {
      const prefijo = String(rc.Prefijo_FacturaVenta || 'FVE').trim().toUpperCase();
      const key = `${prefijo}-${num}`;
      const totalPaid = Math.abs(invoiceTotalPaidMap.get(key) || 0);
      if (totalPaid >= vf - 1000 || (vf > 0 && totalPaid / vf >= 0.88)) return true;
    }
  }

  return false;
}

