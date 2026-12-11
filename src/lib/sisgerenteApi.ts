/**
 * Integración con APIs reales de SISGerente (PBI):
 * 1. GET /consultas/api/consultaClientesDashboardPBI/?identificacion=<NIT>
 *    - Contactos externos (excluye @provexpress.*) priorizando Tesorería/Cartera/Pagos/Contabilidad/FE
 *    - Seguimientos / recordatorios pendientes (estado === "P")
 *    - Concurrencia controlada (10) + caché incremental en memoria y localStorage
 *
 * 2. GET /consultas/api/consultaCuentasPagarEdadesPBI?Tipo_Reporte=D
 *    - Clasificación de edades calculada estrictamente con Dias_Vencidos (corrige bug del campo Rango_Vencimiento)
 *    - Clasificación Mayoristas (6 NITs) vs Otros Proveedores
 */

import { authenticateErp, getErpEndpointUrl } from './carteraApi';
import { isValidEmail, parseAndNormalizeEmails } from './clientContactsStorage';

// ─────────────────────────────────────────────────────────────────────────────
// 1. CONSTANTES Y NORMALIZACIÓN
// ─────────────────────────────────────────────────────────────────────────────

export const MAYORISTAS_NITS = new Set<string>([
  '800091549',
  '900561761',
  '900091709',
  '830018214',
  '800035776',
  '830036108',
]);

/**
 * Normaliza un NIT removiendo el dígito de verificación (-DV), puntos y espacios.
 * Ej: "901.180.401-1" -> "901180401"
 */
export function normalizeNit(rawNit?: string | number | null): string {
  if (rawNit === null || rawNit === undefined) return '';
  const str = String(rawNit).trim();
  if (!str) return '';
  const withoutDv = str.includes('-') ? str.split('-')[0] : str;
  return withoutDv.replace(/[^0-9]/g, '').trim();
}

export function isProvexpressEmail(email: string): boolean {
  return /@provexpress\./i.test(email.trim());
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. TIPOS: API DE CLIENTES (CONTACTOS Y RECORDATORIOS)
// ─────────────────────────────────────────────────────────────────────────────

export interface SisgerenteContactoRaw {
  responsable?: string | null;
  dependencia?: string | null;
  correo_Electronico?: string | null;
  telefono?: string | null;
}

export interface SisgerenteSeguimientoRaw {
  fecha_Inicial?: string | null;
  asunto?: string | null;
  observaciones?: string | null;
  estado?: string | null; // "P" = Pendiente, "C" = Cumplido
  clase_seguimiento?: string | null;
}

export interface SisgerenteClienteRaw {
  identificacion?: string;
  dv?: string;
  empresa?: string;
  estado_Cliente?: string;
  empleado?: string;
  grupo_Personal?: string;
  ciudad?: string;
  direccion?: string;
  correo_Electronico?: string | null;
  fecha_Actualizacion?: string | null;
  contactos?: SisgerenteContactoRaw[];
  seguimientos?: SisgerenteSeguimientoRaw[];
}

export interface ClientContactCandidate {
  email: string;
  responsable: string;
  dependencia: string;
  telefono: string;
  priority: number; // menor = mayor prioridad
}

export interface ClientReminder {
  fechaInicial: string;
  asunto: string;
  observaciones: string;
  estado: 'P' | 'C' | string;
  claseSeguimiento: string;
}

export interface EnrichedSisgerenteClient {
  nit: string;
  empresa: string;
  ciudad?: string;
  direccion?: string;
  primaryEmail: string | null;
  primaryResponsable: string | null;
  primaryDependencia: string | null;
  primaryTelefono: string | null;
  allExternalEmails: string[];
  contacts: ClientContactCandidate[];
  pendingReminders: ClientReminder[];
  totalSeguimientos: number;
  fetchedAt: number;
}

const CLIENT_CACHE_STORAGE_KEY = 'provexpress_sisgerente_clients_cache_v1';
const CLIENT_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 horas

let memoryClientCache: Record<string, EnrichedSisgerenteClient> | null = null;

function loadClientCache(): Record<string, EnrichedSisgerenteClient> {
  if (memoryClientCache) return memoryClientCache;
  if (typeof window === 'undefined') {
    memoryClientCache = {};
    return memoryClientCache;
  }
  try {
    const raw = localStorage.getItem(CLIENT_CACHE_STORAGE_KEY);
    if (!raw) {
      memoryClientCache = {};
      return memoryClientCache;
    }
    const parsed = JSON.parse(raw) as Record<string, EnrichedSisgerenteClient>;
    const now = Date.now();
    const fresh: Record<string, EnrichedSisgerenteClient> = {};
    for (const [nit, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.fetchedAt === 'number' && now - entry.fetchedAt < CLIENT_CACHE_TTL_MS) {
        fresh[nit] = entry;
      }
    }
    memoryClientCache = fresh;
    return memoryClientCache;
  } catch {
    memoryClientCache = {};
    return memoryClientCache;
  }
}

function persistClientCache(cache: Record<string, EnrichedSisgerenteClient>): void {
  memoryClientCache = cache;
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(CLIENT_CACHE_STORAGE_KEY, JSON.stringify(cache));
  } catch (err) {
    console.warn('No se pudo persistir caché de clientes SISGerente:', err);
  }
}

export function getCachedSisgerenteClients(): Record<string, EnrichedSisgerenteClient> {
  return { ...loadClientCache() };
}

export function clearSisgerenteClientsCache(): void {
  memoryClientCache = {};
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(CLIENT_CACHE_STORAGE_KEY);
    } catch {
      // noop
    }
  }
}

/**
 * Puntúa la dependencia para priorizar contactos de cobro/tesorería.
 * Menor número = mayor prioridad.
 */
function getDependencyPriority(dependenciaRaw?: string | null): number {
  const dep = String(dependenciaRaw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  if (!dep) return 50;
  if (dep.includes('tesorer') || dep.includes('cartera') || dep.includes('pago') || dep.includes('cobran') || dep.includes('cxp') || dep.includes('cuentas por pagar')) {
    return 10;
  }
  if (dep.includes('contab') || dep.includes('financ')) {
    return 20;
  }
  if (dep === 'fe' || dep.includes('factur') || dep.includes('recepcion')) {
    return 30;
  }
  if (dep.includes('administr') || dep.includes('gerenc') || dep.includes('compra')) {
    return 40;
  }
  return 50;
}

/**
 * Procesa la respuesta cruda de consultaClientesDashboardPBI aplicando las reglas de negocio:
 * - Excluye correos internos @provexpress.*
 * - Prioriza Tesorería / Cartera / Pagos / Contabilidad / FE
 * - Extrae recordatorios pendientes (estado === "P") ordenados del más reciente al más antiguo
 */
export function parseSisgerenteClient(nit: string, raw: SisgerenteClienteRaw | null): EnrichedSisgerenteClient {
  const cleanNit = normalizeNit(nit);
  if (!raw) {
    return {
      nit: cleanNit,
      empresa: '',
      primaryEmail: null,
      primaryResponsable: null,
      primaryDependencia: null,
      primaryTelefono: null,
      allExternalEmails: [],
      contacts: [],
      pendingReminders: [],
      totalSeguimientos: 0,
      fetchedAt: Date.now(),
    };
  }

  const candidates: ClientContactCandidate[] = [];
  const seenEmails = new Set<string>();

  // 1. Procesar contactos[]
  const rawContactos = Array.isArray(raw.contactos) ? raw.contactos : [];
  for (const c of rawContactos) {
    const dep = String(c.dependencia || '').trim();
    const resp = String(c.responsable || '').trim();
    const tel = String(c.telefono || '').trim();
    const prio = getDependencyPriority(dep);
    const emails = parseAndNormalizeEmails(c.correo_Electronico).filter(
      (em) => isValidEmail(em) && !isProvexpressEmail(em)
    );

    for (const em of emails) {
      candidates.push({
        email: em,
        responsable: resp,
        dependencia: dep || 'General',
        telefono: tel,
        priority: prio,
      });
    }
  }

  // 2. Procesar correo_Electronico a nivel raíz del cliente (prioridad media-baja)
  const rootEmails = parseAndNormalizeEmails(raw.correo_Electronico).filter(
    (em) => isValidEmail(em) && !isProvexpressEmail(em)
  );
  for (const em of rootEmails) {
    candidates.push({
      email: em,
      responsable: 'General',
      dependencia: 'Principal ERP',
      telefono: '',
      priority: 45,
    });
  }

  // Ordenar por prioridad y deduplicar por correo conservando el de mejor prioridad
  candidates.sort((a, b) => a.priority - b.priority);
  const dedupedContacts: ClientContactCandidate[] = [];
  for (const cand of candidates) {
    if (!seenEmails.has(cand.email)) {
      seenEmails.add(cand.email);
      dedupedContacts.push(cand);
    }
  }

  const best = dedupedContacts[0] || null;
  const fallbackTel =
    best?.telefono ||
    rawContactos.map((c) => String(c.telefono || '').trim()).find(Boolean) ||
    null;

  // 3. Procesar seguimientos y extraer recordatorios pendientes (estado === "P")
  const rawSegs = Array.isArray(raw.seguimientos) ? raw.seguimientos : [];
  const pendingReminders: ClientReminder[] = rawSegs
    .filter((s) => String(s.estado || '').trim().toUpperCase() === 'P')
    .map((s) => ({
      fechaInicial: String(s.fecha_Inicial || '').split('T')[0],
      asunto: String(s.asunto || '').trim() || 'Seguimiento pendiente',
      observaciones: String(s.observaciones || '').trim(),
      estado: 'P',
      claseSeguimiento: String(s.clase_seguimiento || '').trim() || 'Gestión',
    }))
    .sort((a, b) => (b.fechaInicial || '').localeCompare(a.fechaInicial || ''));

  return {
    nit: cleanNit,
    empresa: String(raw.empresa || '').trim(),
    ciudad: raw.ciudad ? String(raw.ciudad).trim() : undefined,
    direccion: raw.direccion ? String(raw.direccion).trim() : undefined,
    primaryEmail: best?.email || null,
    primaryResponsable: best?.responsable || null,
    primaryDependencia: best?.dependencia || null,
    primaryTelefono: fallbackTel,
    allExternalEmails: dedupedContacts.map((c) => c.email),
    contacts: dedupedContacts,
    pendingReminders,
    totalSeguimientos: rawSegs.length,
    fetchedAt: Date.now(),
  };
}

/**
 * Consulta un único cliente en SISGerente por NIT normalizado.
 * SIEMPRE incluye ?identificacion=<NIT> y barra final / para evitar 301/504.
 */
export async function fetchClienteDashboardPBI(
  rawNit: string,
  token?: string
): Promise<EnrichedSisgerenteClient | null> {
  const cleanNit = normalizeNit(rawNit);
  if (!cleanNit) return null;

  const authToken = token || (await authenticateErp());
  const url = getErpEndpointUrl('/consultas/api/consultaClientesDashboardPBI/', {
    identificacion: cleanNit,
  });

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${authToken}`,
      'Content-Type': 'application/json',
    },
  });

  if (!res.ok) {
    if (res.status === 404) {
      return parseSisgerenteClient(cleanNit, null);
    }
    throw new Error(`Error consultaClientesDashboardPBI (${res.status}) para NIT ${cleanNit}`);
  }

  const json = await res.json();
  let rawObj: SisgerenteClienteRaw | null = null;

  if (Array.isArray(json)) {
    rawObj = json[0] || null;
  } else if (json && Array.isArray(json.response)) {
    rawObj = json.response[0] || null;
  } else if (json && typeof json === 'object') {
    rawObj = (json.response && typeof json.response === 'object' ? json.response : json) as SisgerenteClienteRaw;
  }

  return parseSisgerenteClient(cleanNit, rawObj);
}

export interface BatchSyncProgress {
  completed: number;
  total: number;
  fromCache: number;
  fetched: number;
  errors: number;
}

/**
 * Consulta por lotes los NITs activos con concurrencia controlada (default 10)
 * y caché incremental. Nunca consulta NITs ya vigentes en caché salvo forceRefresh=true.
 */
export async function fetchClientesBatchPBI(
  rawNits: string[],
  options?: {
    concurrency?: number;
    forceRefresh?: boolean;
    signal?: AbortSignal;
    onBatchUpdate?: (cacheSnapshot: Record<string, EnrichedSisgerenteClient>, progress: BatchSyncProgress) => void;
  }
): Promise<Record<string, EnrichedSisgerenteClient>> {
  const concurrency = Math.max(1, Math.min(options?.concurrency ?? 10, 12));
  const forceRefresh = Boolean(options?.forceRefresh);
  const signal = options?.signal;

  const uniqueNits = Array.from(new Set(rawNits.map((n) => normalizeNit(n)).filter(Boolean)));
  const cache = loadClientCache();
  const now = Date.now();

  const toFetch: string[] = [];
  let fromCache = 0;

  for (const nit of uniqueNits) {
    const existing = cache[nit];
    if (!forceRefresh && existing && now - existing.fetchedAt < CLIENT_CACHE_TTL_MS) {
      fromCache++;
    } else {
      toFetch.push(nit);
    }
  }

  const total = uniqueNits.length;
  let completed = fromCache;
  let fetched = 0;
  let errors = 0;

  if (options?.onBatchUpdate) {
    options.onBatchUpdate({ ...cache }, { completed, total, fromCache, fetched, errors });
  }

  if (toFetch.length === 0) {
    return { ...cache };
  }

  const token = await authenticateErp();
  let cursor = 0;
  let updatesSinceEmit = 0;

  const worker = async () => {
    while (cursor < toFetch.length) {
      if (signal?.aborted) return;
      const idx = cursor++;
      const nit = toFetch[idx];
      try {
        const enriched = await fetchClienteDashboardPBI(nit, token);
        if (enriched) {
          cache[nit] = enriched;
          fetched++;
        }
      } catch (err) {
        errors++;
        console.warn(`[SISGerente Clientes] Error NIT ${nit}:`, err);
      } finally {
        completed++;
        updatesSinceEmit++;
        if (updatesSinceEmit >= 8 || completed === total) {
          updatesSinceEmit = 0;
          persistClientCache(cache);
          if (options?.onBatchUpdate) {
            options.onBatchUpdate({ ...cache }, { completed, total, fromCache, fetched, errors });
          }
        }
      }
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, toFetch.length) }, () => worker());
  await Promise.all(workers);

  persistClientCache(cache);
  return { ...cache };
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. API DE CUENTAS POR PAGAR POR EDADES (Tipo_Reporte=D)
// ─────────────────────────────────────────────────────────────────────────────

export type CxPAgingBucketKey =
  | 'CORRIENTE'
  | '0_30'
  | '31_60'
  | '61_90'
  | '91_120'
  | '121_150'
  | '151_180'
  | '181_MAS';

export const CXP_AGING_ORDER: CxPAgingBucketKey[] = [
  'CORRIENTE',
  '0_30',
  '31_60',
  '61_90',
  '91_120',
  '121_150',
  '151_180',
  '181_MAS',
];

export const CXP_AGING_LABELS: Record<CxPAgingBucketKey, string> = {
  CORRIENTE: 'Corriente (<= 0d)',
  '0_30': '0 - 30 días',
  '31_60': '31 - 60 días',
  '61_90': '61 - 90 días',
  '91_120': '91 - 120 días',
  '121_150': '121 - 150 días',
  '151_180': '151 - 180 días',
  '181_MAS': '181+ días',
};

export interface CxPRecordRaw {
  Identificacion: string;
  Empresa: string;
  Tipo_Documento: string;
  Prefijo: string;
  Numero: number;
  Fecha_Emision: string;
  Fecha_Vencimiento: string;
  Valor_Total: number;
  Valor_Saldo: number;
  Plazo_Pago_Proveedor: number;
  Dias_Plazo: number;
  Dias_Vencidos: number;
  Rango_Vencimiento: string; // Nota: viene mal clasificado en el API, NO usar
}

export interface CxPRecord extends CxPRecordRaw {
  nitNormalizado: string;
  esMayorista: boolean;
  categoriaEdad: CxPAgingBucketKey;
  estaVencida: boolean;
}

export interface CxPAgingBucketSummary {
  key: CxPAgingBucketKey;
  label: string;
  count: number;
  valor: number;
  porcentaje: number;
  mayoristasValor: number;
  otrosValor: number;
}

export interface CxPSupplierGroupSummary {
  total: number;
  corriente: number;
  vencido: number;
  count: number;
  venceSemana1: number; // Próximos 7 días (o ya vencido <= 7d según proyección)
  venceSemana2: number; // Días 8 a 14 desde hoy
}

export interface CxPSummaryState {
  records: CxPRecord[];
  totalGeneral: number;
  totalCorriente: number;
  totalVencido: number;
  totalVencidoMas30: number;
  totalDocs: number;
  agingBuckets: CxPAgingBucketSummary[];
  mayoristas: CxPSupplierGroupSummary;
  otros: CxPSupplierGroupSummary;
  byTipoDocumento: Array<{ tipo: string; count: number; valor: number }>;
  topProveedores: Array<{
    nit: string;
    empresa: string;
    esMayorista: boolean;
    totalSaldo: number;
    corriente: number;
    vencido: number;
    docs: number;
  }>;
  fechaConsulta: string;
}

/**
 * Clasifica la edad de una Cuenta por Pagar estrictamente por Dias_Vencidos
 * (corrigiendo el bug de Rango_Vencimiento del API SISGerente).
 */
export function classifyCxPAging(diasVencidos: number): CxPAgingBucketKey {
  const d = Number(diasVencidos) || 0;
  if (d <= 0) return 'CORRIENTE';
  if (d <= 30) return '0_30';
  if (d <= 60) return '31_60';
  if (d <= 90) return '61_90';
  if (d <= 120) return '91_120';
  if (d <= 150) return '121_150';
  if (d <= 180) return '151_180';
  return '181_MAS';
}

let cachedCxPData: { data: CxPSummaryState; timestamp: number } | null = null;
const CXP_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos

export async function fetchCuentasPagarEdadesPBI(forceRefresh = false): Promise<CxPSummaryState> {
  if (!forceRefresh && cachedCxPData && Date.now() - cachedCxPData.timestamp < CXP_CACHE_TTL_MS) {
    return cachedCxPData.data;
  }

  const token = await authenticateErp();
  // Tipo_Reporte=D es obligatorio (sin él o con R devuelve HTTP 500)
  const url = getErpEndpointUrl('/consultas/api/consultaCuentasPagarEdadesPBI', {
    Tipo_Reporte: 'D',
  });

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });

  if (!res.ok) {
    throw new Error(`Error consultaCuentasPagarEdadesPBI (${res.status}): ${res.statusText}`);
  }

  const json = await res.json();
  const rawList: CxPRecordRaw[] = Array.isArray(json)
    ? json
    : Array.isArray(json?.response)
    ? json.response
    : [];

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const msPerDay = 24 * 60 * 60 * 1000;

  const bucketMap = new Map<CxPAgingBucketKey, { count: number; valor: number; mayoristasValor: number; otrosValor: number }>();
  CXP_AGING_ORDER.forEach((k) => bucketMap.set(k, { count: 0, valor: 0, mayoristasValor: 0, otrosValor: 0 }));

  const tipoMap = new Map<string, { count: number; valor: number }>();
  const provMap = new Map<
    string,
    { nit: string; empresa: string; esMayorista: boolean; totalSaldo: number; corriente: number; vencido: number; docs: number }
  >();

  const mayoristas: CxPSupplierGroupSummary = {
    total: 0,
    corriente: 0,
    vencido: 0,
    count: 0,
    venceSemana1: 0,
    venceSemana2: 0,
  };
  const otros: CxPSupplierGroupSummary = {
    total: 0,
    corriente: 0,
    vencido: 0,
    count: 0,
    venceSemana1: 0,
    venceSemana2: 0,
  };

  let totalGeneral = 0;
  let totalCorriente = 0;
  let totalVencido = 0;
  let totalVencidoMas30 = 0;

  const records: CxPRecord[] = rawList.map((raw) => {
    const nitNorm = normalizeNit(raw.Identificacion);
    const esMayorista = MAYORISTAS_NITS.has(nitNorm);
    const diasVenc = Number(raw.Dias_Vencidos) || 0;
    const saldo = Number(raw.Valor_Saldo) || 0;
    const categoriaEdad = classifyCxPAging(diasVenc);
    const estaVencida = diasVenc > 0;

    totalGeneral += saldo;
    if (estaVencida) {
      totalVencido += saldo;
      if (diasVenc > 30) totalVencidoMas30 += saldo;
    } else {
      totalCorriente += saldo;
    }

    // Bucket
    const b = bucketMap.get(categoriaEdad)!;
    b.count += 1;
    b.valor += saldo;
    if (esMayorista) b.mayoristasValor += saldo;
    else b.otrosValor += saldo;

    // Mayoristas vs Otros + vencimientos próximas 2 semanas
    const grp = esMayorista ? mayoristas : otros;
    grp.total += saldo;
    grp.count += 1;
    if (estaVencida) grp.vencido += saldo;
    else grp.corriente += saldo;

    if (raw.Fecha_Vencimiento) {
      const dueDate = new Date(String(raw.Fecha_Vencimiento).split('T')[0] + 'T00:00:00');
      if (!isNaN(dueDate.getTime())) {
        const diffDays = Math.round((dueDate.getTime() - today.getTime()) / msPerDay);
        if (diffDays >= 0 && diffDays <= 7) {
          grp.venceSemana1 += saldo;
        } else if (diffDays >= 8 && diffDays <= 14) {
          grp.venceSemana2 += saldo;
        }
      }
    }

    // Tipo Documento
    const tipo = String(raw.Tipo_Documento || 'Otro').trim();
    const tEntry = tipoMap.get(tipo) || { count: 0, valor: 0 };
    tEntry.count += 1;
    tEntry.valor += saldo;
    tipoMap.set(tipo, tEntry);

    // Top Proveedores
    const pKey = nitNorm || String(raw.Empresa || 'SIN-NIT').trim();
    const pEntry = provMap.get(pKey) || {
      nit: nitNorm || String(raw.Identificacion || ''),
      empresa: String(raw.Empresa || 'Sin nombre').trim(),
      esMayorista,
      totalSaldo: 0,
      corriente: 0,
      vencido: 0,
      docs: 0,
    };
    pEntry.totalSaldo += saldo;
    if (estaVencida) pEntry.vencido += saldo;
    else pEntry.corriente += saldo;
    pEntry.docs += 1;
    provMap.set(pKey, pEntry);

    return {
      ...raw,
      nitNormalizado: nitNorm,
      esMayorista,
      categoriaEdad,
      estaVencida,
    };
  });

  const agingBuckets: CxPAgingBucketSummary[] = CXP_AGING_ORDER.map((key) => {
    const b = bucketMap.get(key)!;
    return {
      key,
      label: CXP_AGING_LABELS[key],
      count: b.count,
      valor: b.valor,
      porcentaje: totalGeneral !== 0 ? (b.valor / totalGeneral) * 100 : 0,
      mayoristasValor: b.mayoristasValor,
      otrosValor: b.otrosValor,
    };
  });

  const byTipoDocumento = Array.from(tipoMap.entries())
    .map(([tipo, v]) => ({ tipo, ...v }))
    .sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor));

  const topProveedores = Array.from(provMap.values())
    .sort((a, b) => b.totalSaldo - a.totalSaldo)
    .slice(0, 30);

  const summary: CxPSummaryState = {
    records,
    totalGeneral,
    totalCorriente,
    totalVencido,
    totalVencidoMas30,
    totalDocs: records.length,
    agingBuckets,
    mayoristas,
    otros,
    byTipoDocumento,
    topProveedores,
    fechaConsulta: new Date().toISOString(),
  };

  cachedCxPData = { data: summary, timestamp: Date.now() };
  return summary;
}
