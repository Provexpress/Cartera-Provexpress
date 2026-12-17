import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Loader2,
  Mail,
  MailCheck,
  MailWarning,
  Phone,
  RefreshCw,
  Search,
  User,
  Users,
  X,
} from 'lucide-react';
import type { CarteraRecord, CustomerSummary, UserProfile } from '../types';
import { formatCurrency, formatNumber } from '../lib/carteraApi';
import {
  getAllClientContacts,
  syncClientContactsFromSupabase,
  parseAndNormalizeEmails,
  type ClientContact,
} from '../lib/clientContactsStorage';
import {
  fetchClientesBatchPBI,
  getCachedSisgerenteClients,
  isProvexpressEmail,
  normalizeNit,
  type BatchSyncProgress,
  type EnrichedSisgerenteClient,
} from '../lib/sisgerenteApi';
import { ClientContactModal } from './ClientContactModal';
import { CustomerInvoicesModal } from './CustomerInvoicesModal';

interface Props {
  customers: CustomerSummary[];
  allRecords: CarteraRecord[];
  currentUser?: UserProfile | null;
  onSelectRecord?: (record: CarteraRecord) => void;
}

type ContactFilter = 'all' | 'with_email' | 'without_email' | 'overdue' | 'with_reminders';
type SortOrder = 'saldo_desc' | 'vencido_desc' | 'nombre_asc' | 'docs_desc' | 'reminders_desc';

export function ClientesView({
  customers,
  allRecords,
  currentUser,
  onSelectRecord,
}: Props) {
  const [contacts, setContacts] = useState<Record<string, ClientContact>>({});
  const [sisgerenteMap, setSisgerenteMap] = useState<Record<string, EnrichedSisgerenteClient>>(() =>
    getCachedSisgerenteClients()
  );
  const [syncProgress, setSyncProgress] = useState<BatchSyncProgress | null>(null);
  const [isSyncingApi, setIsSyncingApi] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [remindersModalCustomer, setRemindersModalCustomer] = useState<{
    customer: CustomerSummary;
    enriched: EnrichedSisgerenteClient;
  } | null>(null);
  const syncAbortRef = useRef<AbortController | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [contactFilter, setContactFilter] = useState<ContactFilter>('all');
  const [selectedGrupo, setSelectedGrupo] = useState<number | 'all'>('all');
  const [sortBy, setSortBy] = useState<SortOrder>('saldo_desc');
  const [isExporting, setIsExporting] = useState(false);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);

  // Modales
  const [editingCustomer, setEditingCustomer] = useState<CustomerSummary | null>(null);
  const [inspectingCustomer, setInspectingCustomer] = useState<CustomerSummary | null>(null);

  // Sincronización incremental contra SISGerente (solo NITs con facturas activas)
  const runSisgerenteSync = async (forceRefresh = false) => {
    if (customers.length === 0) return;
    if (syncAbortRef.current) {
      syncAbortRef.current.abort();
    }
    const controller = new AbortController();
    syncAbortRef.current = controller;
    setIsSyncingApi(true);

    try {
      const activeNits = customers.map((c) => normalizeNit(c.nit)).filter(Boolean);
      const updated = await fetchClientesBatchPBI(activeNits, {
        concurrency: 10,
        forceRefresh,
        signal: controller.signal,
        onBatchUpdate: (snapshot, progress) => {
          setSisgerenteMap(snapshot);
          setSyncProgress(progress);
        },
      });
      if (!controller.signal.aborted) {
        setSisgerenteMap(updated);
      }
    } catch (err) {
      console.warn('Error sincronizando contactos SISGerente:', err);
    } finally {
      if (!controller.signal.aborted) {
        setIsSyncingApi(false);
      }
    }
  };

  useEffect(() => {
    void runSisgerenteSync(false);
    return () => {
      syncAbortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers.length]);

  const handleCopyEmail = (text: string, key: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    });
  };

  // Helper para resolver correos/datos combinados de un cliente (Manual > SISGerente API > Siesa Cartera)
  const resolveCustomerData = (c: CustomerSummary) => {
    const manual = contacts[c.nit];
    const nitNorm = normalizeNit(c.nit);
    const sisg = sisgerenteMap[nitNorm];

    const manualEmails = parseAndNormalizeEmails(manual?.correoTesoreria).filter((e) => !isProvexpressEmail(e));
    const sisgEmails = sisg?.allExternalEmails || [];
    const siesaEmails = parseAndNormalizeEmails(c.correoCliente).filter((e) => !isProvexpressEmail(e));

    let emailList: string[] = [];
    let emailSource: 'manual' | 'sisgerente' | 'siesa' | 'none' = 'none';

    if (manualEmails.length > 0) {
      emailList = manualEmails;
      emailSource = 'manual';
    } else if (sisgEmails.length > 0) {
      emailList = sisgEmails;
      emailSource = 'sisgerente';
    } else if (siesaEmails.length > 0) {
      emailList = siesaEmails;
      emailSource = 'siesa';
    }

    const responsable = manual?.contactoTesoreria || sisg?.primaryResponsable || '';
    const dependencia = sisg?.primaryDependencia || '';
    const telefono = manual?.telefonoTesoreria || sisg?.primaryTelefono || '';
    const pendingReminders = sisg?.pendingReminders || [];

    return {
      manual,
      sisg,
      emailList,
      emailSource,
      hasEmail: emailList.length > 0,
      responsable,
      dependencia,
      telefono,
      pendingReminders,
    };
  };

  // Cargar contactos iniciales y sincronizar
  useEffect(() => {
    setContacts(getAllClientContacts());
    void syncClientContactsFromSupabase().then((loaded) => {
      setContacts({ ...loaded });
    });

    const handleContactUpdate = (e: any) => {
      if (e.detail && e.detail.nit) {
        setContacts((prev) => ({
          ...prev,
          [e.detail.nit]: e.detail,
        }));
      }
    };

    window.addEventListener('client-contact-updated', handleContactUpdate);
    return () => window.removeEventListener('client-contact-updated', handleContactUpdate);
  }, []);

  // Métricas generales del directorio
  const stats = useMemo(() => {
    const total = customers.length;
    let conCorreo = 0;
    let conVencido = 0;
    let conRecordatorios = 0;
    let totalRecordatoriosP = 0;
    let totalSaldo = 0;
    let totalVencido = 0;

    customers.forEach((c) => {
      totalSaldo += c.totalSaldo;
      totalVencido += c.totalVencido;
      if (c.totalVencido > 0) conVencido += 1;
      const resolved = resolveCustomerData(c);
      if (resolved.hasEmail) {
        conCorreo += 1;
      }
      if (resolved.pendingReminders.length > 0) {
        conRecordatorios += 1;
        totalRecordatoriosP += resolved.pendingReminders.length;
      }
    });

    const sinCorreo = total - conCorreo;
    const pctCobertura = total > 0 ? (conCorreo / total) * 100 : 0;

    return {
      total,
      conCorreo,
      sinCorreo,
      conVencido,
      conRecordatorios,
      totalRecordatoriosP,
      totalSaldo,
      totalVencido,
      pctCobertura,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers, contacts, sisgerenteMap]);

  // Lista filtrada de clientes
  const filteredCustomers = useMemo(() => {
    let list = customers;

    // Filtro por término de búsqueda
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase().trim();
      list = list.filter((c) => {
        const resolved = resolveCustomerData(c);
        return (
          c.nit.toLowerCase().includes(q) ||
          c.empresa.toLowerCase().includes(q) ||
          c.comercial.toLowerCase().includes(q) ||
          c.directorNombre.toLowerCase().includes(q) ||
          resolved.emailList.some((em) => em.toLowerCase().includes(q)) ||
          resolved.responsable.toLowerCase().includes(q) ||
          resolved.pendingReminders.some(
            (r) => r.asunto.toLowerCase().includes(q) || r.observaciones.toLowerCase().includes(q)
          )
        );
      });
    }

    // Filtro por grupo
    if (selectedGrupo !== 'all') {
      list = list.filter((c) => c.grupo === selectedGrupo);
    }

    // Filtro por estado de contacto
    if (contactFilter === 'with_email') {
      list = list.filter((c) => resolveCustomerData(c).hasEmail);
    } else if (contactFilter === 'without_email') {
      list = list.filter((c) => !resolveCustomerData(c).hasEmail);
    } else if (contactFilter === 'overdue') {
      list = list.filter((c) => c.totalVencido > 0);
    } else if (contactFilter === 'with_reminders') {
      list = list.filter((c) => resolveCustomerData(c).pendingReminders.length > 0);
    }

    // Ordenamiento
    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'saldo_desc':
          return b.totalSaldo - a.totalSaldo;
        case 'vencido_desc':
          return b.totalVencido - a.totalVencido;
        case 'nombre_asc':
          return a.empresa.localeCompare(b.empresa);
        case 'docs_desc':
          return b.docCount - a.docCount;
        case 'reminders_desc':
          return (
            resolveCustomerData(b).pendingReminders.length -
            resolveCustomerData(a).pendingReminders.length ||
            b.totalVencido - a.totalVencido
          );
        default:
          return b.totalSaldo - a.totalSaldo;
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers, contacts, sisgerenteMap, searchTerm, selectedGrupo, contactFilter, sortBy]);

  // Descarga de Excel profesional
  const handleExportExcel = async () => {
    try {
      setIsExporting(true);
      const { generateCustomerDirectoryExcel, downloadBufferAsFile } = await import('../lib/excelGenerator');
      const { buffer, filename } = await generateCustomerDirectoryExcel(
        filteredCustomers,
        contacts,
        contactFilter === 'all' ? 'Completo' : contactFilter
      );
      downloadBufferAsFile(buffer, filename);
    } catch (err: any) {
      console.error('Error al exportar directorio a Excel:', err);
      alert('Error al generar Excel del directorio.');
    } finally {
      setIsExporting(false);
    }
  };

  // Facturas del cliente inspeccionado
  const inspectingRecords = useMemo(() => {
    if (!inspectingCustomer) return [];
    return allRecords.filter((r) => r.Identificacion === inspectingCustomer.nit);
  }, [inspectingCustomer, allRecords]);

  // Reset de página al cambiar filtros
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, contactFilter, selectedGrupo, sortBy, pageSize]);

  // Paginación
  const totalPages = Math.max(1, Math.ceil(filteredCustomers.length / pageSize));
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);
  const paginatedCustomers = useMemo(() => {
    const start = (safeCurrentPage - 1) * pageSize;
    return filteredCustomers.slice(start, start + pageSize);
  }, [filteredCustomers, safeCurrentPage, pageSize]);

  return (
    <div className="clientes-view-container" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* 1. HERO BANNER DE DIRECTORIO */}
      <div
        className="hero-banner"
        style={{
          background: 'linear-gradient(135deg, rgba(255, 255, 255, 0.95), rgba(240, 249, 255, 0.9))',
          borderColor: '#bae6fd',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 16,
        }}
      >
        <div>
          <div className="eyebrow blue" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Users size={14} />
            <span>Directorio de Clientes & Contactos de Tesorería Provexpress</span>
          </div>
          <h1 style={{ fontSize: 26, fontWeight: 800, margin: '8px 0 4px', color: '#0f172a' }}>
            Base Maestra de Clientes y Tesorería
          </h1>
          <p style={{ margin: 0, color: '#475569', fontSize: 13.5 }}>
            Consolide los correos de facturación y tesorería de cada cliente para agilizar la gestión de cobro, conciliación y envío de estados de cuenta.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {syncProgress && (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '7px 12px',
                borderRadius: 10,
                backgroundColor: isSyncingApi ? '#eff6ff' : '#f0fdf4',
                border: `1px solid ${isSyncingApi ? '#bfdbfe' : '#bbf7d0'}`,
                fontSize: 12,
                fontWeight: 600,
                color: isSyncingApi ? '#1d4ed8' : '#15803d',
              }}
              title="Consulta incremental a SISGerente (consultaClientesDashboardPBI) únicamente para NITs activos"
            >
              {isSyncingApi ? (
                <Loader2 size={14} className="spinner" />
              ) : (
                <Bell size={14} />
              )}
              <span>
                SISGerente: {syncProgress.completed}/{syncProgress.total} NITs
                {isSyncingApi ? ' cargando...' : ' sincronizados'}
              </span>
            </div>
          )}

          <button
            type="button"
            className="button button-secondary"
            onClick={() => void runSisgerenteSync(true)}
            disabled={isSyncingApi}
            style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '10px 14px', fontWeight: 700 }}
            title="Refrescar contactos y recordatorios pendientes desde SISGerente API"
          >
            <RefreshCw size={14} className={isSyncingApi ? 'spinner' : ''} />
            <span>{isSyncingApi ? 'Sincronizando...' : 'Actualizar SISGerente'}</span>
          </button>

          <button
            type="button"
            className="button button-primary"
            onClick={handleExportExcel}
            disabled={isExporting}
            style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 18px', fontWeight: 700 }}
          >
            <Download size={15} />
            <span>{isExporting ? 'Generando Excel...' : 'Descargar Directorio Excel'}</span>
          </button>
        </div>
      </div>

      {/* 2. TARJETAS KPI DE COBERTURA */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: 14,
        }}
      >
        {/* Total Clientes */}
        <div className="aging-card" style={{ padding: '16px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
              Total Clientes Activos
            </span>
            <Users size={18} color="#2563eb" />
          </div>
          <div style={{ fontSize: 26, fontWeight: 800, color: '#0f172a' }}>
            {formatNumber(stats.total)}
          </div>
          <span style={{ fontSize: 12, color: '#64748b', marginTop: 4, display: 'block' }}>
            Con saldo vigente en cartera
          </span>
        </div>

        {/* Cobertura de Correo Registrado */}
        <div
          className="aging-card"
          style={{
            padding: '16px 20px',
            backgroundColor: stats.pctCobertura >= 50 ? '#f0fdf4' : '#fffbeb',
            borderColor: stats.pctCobertura >= 50 ? '#bbf7d0' : '#fde68a',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#166534', textTransform: 'uppercase' }}>
              Con Correo Tesorería
            </span>
            <MailCheck size={18} color="#16a34a" />
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ fontSize: 26, fontWeight: 800, color: '#166534' }}>
              {formatNumber(stats.conCorreo)}
            </span>
            <span style={{ fontSize: 14, fontWeight: 700, color: '#15803d' }}>
              ({stats.pctCobertura.toFixed(1)}%)
            </span>
          </div>
          <div style={{ width: '100%', height: 6, backgroundColor: '#e2e8f0', borderRadius: 3, marginTop: 8, overflow: 'hidden' }}>
            <div
              style={{
                width: `${Math.min(100, stats.pctCobertura)}%`,
                height: '100%',
                backgroundColor: '#16a34a',
                borderRadius: 3,
                transition: 'width 0.4s ease',
              }}
            />
          </div>
        </div>

        {/* Clientes Pendientes por Contacto */}
        <div
          className="aging-card"
          style={{
            padding: '16px 20px',
            backgroundColor: stats.sinCorreo > 0 ? '#fff1f2' : '#f8fafc',
            borderColor: stats.sinCorreo > 0 ? '#fecdd3' : '#e2e8f0',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#9f1239', textTransform: 'uppercase' }}>
              Pendientes de Correo
            </span>
            <MailWarning size={18} color="#e11d48" />
          </div>
          <div style={{ fontSize: 26, fontWeight: 800, color: '#9f1239' }}>
            {formatNumber(stats.sinCorreo)}
          </div>
          <span style={{ fontSize: 12, color: '#9f1239', marginTop: 4, display: 'block' }}>
            Requieren registrar contacto
          </span>
        </div>

        {/* Recordatorios Pendientes (estado === "P") */}
        <div
          className="aging-card"
          style={{
            padding: '16px 20px',
            backgroundColor: stats.conRecordatorios > 0 ? '#fffbeb' : '#f8fafc',
            borderColor: stats.conRecordatorios > 0 ? '#fde68a' : '#e2e8f0',
            cursor: 'pointer',
          }}
          onClick={() => setContactFilter(contactFilter === 'with_reminders' ? 'all' : 'with_reminders')}
          title="Filtrar clientes con recordatorios pendientes en SISGerente (estado P)"
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#92400e', textTransform: 'uppercase' }}>
              Recordatorios (P)
            </span>
            <Bell size={18} color="#d97706" />
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ fontSize: 26, fontWeight: 800, color: '#92400e' }}>
              {formatNumber(stats.totalRecordatoriosP)}
            </span>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: '#b45309' }}>
              en {stats.conRecordatorios} clientes
            </span>
          </div>
          <span style={{ fontSize: 12, color: '#b45309', marginTop: 4, display: 'block' }}>
            Seguimientos pendientes SISGerente
          </span>
        </div>

        {/* Saldo Total de Cartera */}
        <div className="aging-card" style={{ padding: '16px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
              Saldo Total Cartera
            </span>
            <FileSpreadsheet size={18} color="#475569" />
          </div>
          <div style={{ fontSize: 24, fontWeight: 800, color: '#0f172a' }}>
            {formatCurrency(stats.totalSaldo)}
          </div>
          <span style={{ fontSize: 12, color: '#dc2626', fontWeight: 600, marginTop: 4, display: 'block' }}>
            {formatCurrency(stats.totalVencido)} en mora ({stats.totalSaldo > 0 ? ((stats.totalVencido / stats.totalSaldo) * 100).toFixed(1) : 0}%)
          </span>
        </div>
      </div>

      {/* 3. BARRA DE HERRAMIENTAS: BÚSQUEDA, FILTROS Y ORDENAMIENTO */}
      <div
        className="filter-bar"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
          padding: '14px 18px',
        }}
      >
        {/* Barra de búsqueda */}
        <div style={{ position: 'relative', minWidth: 260, flex: '1 1 280px' }}>
          <Search
            size={16}
            style={{
              position: 'absolute',
              left: 12,
              top: '50%',
              transform: 'translateY(-50%)',
              color: '#94a3b8',
            }}
          />
          <input
            type="text"
            placeholder="Buscar por Empresa, NIT, Comercial, Correo o Contacto…"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{
              width: '100%',
              padding: '9px 12px 9px 36px',
              borderRadius: 10,
              border: '1px solid #cbd5e1',
              fontSize: 13.5,
              backgroundColor: '#ffffff',
              outline: 'none',
            }}
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              style={{
                position: 'absolute',
                right: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                color: '#94a3b8',
              }}
            >
              <X size={15} />
            </button>
          )}
        </div>

        {/* Chips de filtro por correo */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`preset-chip ${contactFilter === 'all' ? 'active' : ''}`}
            onClick={() => setContactFilter('all')}
          >
            Todos ({stats.total})
          </button>
          <button
            type="button"
            className={`preset-chip ${contactFilter === 'with_email' ? 'active' : ''}`}
            onClick={() => setContactFilter('with_email')}
            style={contactFilter === 'with_email' ? { backgroundColor: '#16a34a', color: '#fff' } : {}}
          >
            Con Correo ({stats.conCorreo})
          </button>
          <button
            type="button"
            className={`preset-chip ${contactFilter === 'without_email' ? 'active' : ''}`}
            onClick={() => setContactFilter('without_email')}
            style={contactFilter === 'without_email' ? { backgroundColor: '#e11d48', color: '#fff' } : {}}
          >
            Sin Correo ({stats.sinCorreo})
          </button>
          <button
            type="button"
            className={`preset-chip ${contactFilter === 'overdue' ? 'active' : ''}`}
            onClick={() => setContactFilter('overdue')}
          >
            Con Mora ({stats.conVencido})
          </button>
          <button
            type="button"
            className={`preset-chip ${contactFilter === 'with_reminders' ? 'active' : ''}`}
            onClick={() => setContactFilter('with_reminders')}
          >
            🔔 Recordatorios P ({stats.conRecordatorios})
          </button>
        </div>

        {/* Selector de Grupo */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <select
            value={String(selectedGrupo)}
            onChange={(e) => setSelectedGrupo(e.target.value === 'all' ? 'all' : Number(e.target.value))}
            style={{
              padding: '7px 10px',
              borderRadius: 8,
              border: '1px solid #cbd5e1',
              fontSize: 12.5,
              backgroundColor: '#ffffff',
              fontWeight: 600,
              color: '#334155',
            }}
          >
            <option value="all">Todos los Grupos</option>
            <option value="1">Grupo 1 (Novoa)</option>
            <option value="2">Grupo 2 (Caballero)</option>
            <option value="3">Grupo 3 (Beltrán)</option>
            <option value="4">Grupo 4 (Romero)</option>
            <option value="0">Gerencia / Especiales</option>
          </select>

          {/* Selector de Orden */}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOrder)}
            style={{
              padding: '7px 10px',
              borderRadius: 8,
              border: '1px solid #cbd5e1',
              fontSize: 12.5,
              backgroundColor: '#ffffff',
              fontWeight: 600,
              color: '#334155',
            }}
          >
            <option value="saldo_desc">Mayor Saldo</option>
            <option value="vencido_desc">Mayor Saldo Vencido</option>
            <option value="reminders_desc">Más Recordatorios (P)</option>
            <option value="nombre_asc">Nombre Empresa (A-Z)</option>
            <option value="docs_desc">Más Facturas</option>
          </select>
        </div>
      </div>

      {/* 4. TABLA DE CLIENTES Y CONTACTOS */}
      <div
        className="table-card"
        style={{
          borderRadius: 14,
          overflow: 'hidden',
          border: '1px solid #e2e8f0',
          backgroundColor: '#ffffff',
          boxShadow: '0 2px 10px rgba(0,0,0,0.03)',
        }}
      >
        <div
          style={{
            padding: '14px 20px',
            borderBottom: '1px solid #f1f5f9',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: '#fafbfc',
          }}
        >
          <span style={{ fontSize: 13.5, fontWeight: 700, color: '#334155' }}>
            Mostrando {formatNumber(filteredCustomers.length)} clientes
            {searchTerm ? ` filtrados por "${searchTerm}"` : ''}
          </span>
          <span style={{ fontSize: 12, color: '#64748b' }}>
            Haga clic en <strong>"Editar Contacto"</strong> para registrar o actualizar el correo de tesorería.
          </span>
        </div>

        <div className="custom-scroll" style={{ overflowX: 'auto', maxHeight: '72vh' }}>
          <table className="cartera-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead style={{ position: 'sticky', top: 0, zIndex: 5, backgroundColor: '#f8fafc' }}>
              <tr style={{ backgroundColor: '#f8fafc', borderBottom: '2px solid #e2e8f0' }}>
                <th style={{ padding: '12px 14px', textAlign: 'left', minWidth: 260, backgroundColor: '#f8fafc' }}>Cliente / Razón Social</th>
                <th style={{ padding: '12px 14px', textAlign: 'left', minWidth: 200, backgroundColor: '#f8fafc' }}>Comercial & Grupo</th>
                <th style={{ padding: '12px 14px', textAlign: 'right', minWidth: 150, backgroundColor: '#f8fafc' }}>Saldo Total</th>
                <th style={{ padding: '12px 14px', textAlign: 'right', minWidth: 140, backgroundColor: '#f8fafc' }}>Estado Mora</th>
                <th style={{ padding: '12px 14px', textAlign: 'left', minWidth: 280, backgroundColor: '#f8fafc' }}>Contacto Tesorería / Correo</th>
                <th style={{ padding: '12px 14px', textAlign: 'left', minWidth: 220, backgroundColor: '#f8fafc' }}>Recordatorios Pendientes (P)</th>
                <th style={{ padding: '12px 14px', textAlign: 'center', minWidth: 150, backgroundColor: '#f8fafc' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {paginatedCustomers.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '40px 20px', color: '#64748b' }}>
                    <Users size={32} style={{ margin: '0 auto 10px', opacity: 0.5 }} />
                    <p style={{ margin: 0, fontWeight: 600 }}>No se encontraron clientes con los filtros seleccionados.</p>
                  </td>
                </tr>
              ) : (
                paginatedCustomers.map((cust) => {
                  const resolved = resolveCustomerData(cust);
                  const {
                    emailList,
                    emailSource,
                    hasEmail,
                    responsable,
                    dependencia,
                    telefono,
                    pendingReminders,
                    sisg,
                  } = resolved;
                  const pctVencido = cust.totalSaldo > 0 ? (cust.totalVencido / cust.totalSaldo) * 100 : 0;

                  return (
                    <tr
                      key={cust.nit}
                      style={{
                        borderBottom: '1px solid #f1f5f9',
                        transition: 'background-color 0.15s ease',
                      }}
                      className="client-row-hover"
                    >
                      {/* 1. Cliente / NIT */}
                      <td style={{ padding: '12px 14px', verticalAlign: 'top' }}>
                        <div style={{ fontWeight: 800, color: '#0f172a', fontSize: 13.5 }}>
                          {cust.empresa}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                          <span style={{ fontSize: 11.5, color: '#64748b', fontWeight: 600, fontFamily: 'monospace' }}>
                            NIT: {cust.nit}{cust.dv ? `-${cust.dv}` : ''}
                          </span>
                          <span
                            className="badge"
                            style={{
                              fontSize: 10,
                              padding: '1px 6px',
                              backgroundColor: cust.estadoCliente === 'Activo' ? '#dcfce7' : '#fee2e2',
                              color: cust.estadoCliente === 'Activo' ? '#15803d' : '#b91c1c',
                            }}
                          >
                            {cust.estadoCliente || 'Activo'}
                          </span>
                        </div>
                      </td>

                      {/* 2. Comercial & Grupo */}
                      <td style={{ padding: '12px 14px', verticalAlign: 'top' }}>
                        <div style={{ fontWeight: 600, color: '#334155' }}>
                          {cust.comercial}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                          <span
                            className="badge"
                            style={{
                              fontSize: 10.5,
                              padding: '2px 6px',
                              backgroundColor: '#f1f5f9',
                              color: '#475569',
                              fontWeight: 700,
                            }}
                          >
                            G{cust.grupo}: {cust.directorNombre}
                          </span>
                        </div>
                      </td>

                      {/* 3. Saldo Total */}
                      <td style={{ padding: '12px 14px', textAlign: 'right', verticalAlign: 'top' }}>
                        <div style={{ fontWeight: 800, color: '#0f172a', fontSize: 14 }}>
                          {formatCurrency(cust.totalSaldo)}
                        </div>
                        <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>
                          {cust.docCount} facturas
                        </div>
                      </td>

                      {/* 4. Estado de Mora */}
                      <td style={{ padding: '12px 14px', textAlign: 'right', verticalAlign: 'top' }}>
                        {cust.totalVencido > 0 ? (
                          <>
                            <div style={{ fontWeight: 800, color: '#dc2626', fontSize: 13.5 }}>
                              {formatCurrency(cust.totalVencido)}
                            </div>
                            <div style={{ fontSize: 11, color: '#b91c1c', fontWeight: 700, marginTop: 2 }}>
                              {pctVencido.toFixed(0)}% en mora
                            </div>
                          </>
                        ) : (
                          <span
                            className="badge"
                            style={{
                              backgroundColor: '#dcfce7',
                              color: '#15803d',
                              fontWeight: 700,
                              fontSize: 11,
                              padding: '3px 8px',
                            }}
                          >
                            Al Día (100% Corriente)
                          </span>
                        )}
                      </td>

                      {/* 5. Contacto Tesorería */}
                      <td style={{ padding: '12px 14px', verticalAlign: 'top' }}>
                        {hasEmail ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                              {emailSource === 'sisgerente' && (
                                <span
                                  className="badge"
                                  style={{
                                    fontSize: 9.5,
                                    padding: '1px 6px',
                                    backgroundColor: '#dbeafe',
                                    color: '#1e40af',
                                    fontWeight: 700,
                                    borderRadius: 4,
                                  }}
                                  title="Correo obtenido automáticamente desde SISGerente (excluye @provexpress.*)"
                                >
                                  SISGerente{dependencia ? ` · ${dependencia}` : ''}
                                </span>
                              )}
                              {emailSource === 'siesa' && (
                                <span
                                  className="badge"
                                  style={{
                                    fontSize: 9.5,
                                    padding: '1px 5px',
                                    backgroundColor: '#e0f2fe',
                                    color: '#0369a1',
                                    fontWeight: 700,
                                    borderRadius: 4,
                                  }}
                                >
                                  ERP Siesa
                                </span>
                              )}
                              {emailList.length > 1 && (
                                <span
                                  style={{
                                    fontSize: 10.5,
                                    fontWeight: 700,
                                    color: '#1e293b',
                                    backgroundColor: '#f1f5f9',
                                    padding: '1px 6px',
                                    borderRadius: 4,
                                  }}
                                >
                                  {emailList.length} correos
                                </span>
                              )}
                              <a
                                href={`mailto:${emailList.join(',')}`}
                                style={{
                                  fontSize: 11,
                                  color: '#0284c7',
                                  textDecoration: 'none',
                                  fontWeight: 700,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 3,
                                }}
                                title={`Enviar correo a ${emailList.join(', ')}`}
                              >
                                <Mail size={11} />
                                <span>Enviar</span>
                              </a>
                              <button
                                type="button"
                                onClick={() => handleCopyEmail(emailList.join('; '), `${cust.nit}-all`)}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 3,
                                  background: '#f8fafc',
                                  border: '1px solid #cbd5e1',
                                  borderRadius: 5,
                                  padding: '1px 6px',
                                  fontSize: 10.5,
                                  fontWeight: 600,
                                  color: copiedKey === `${cust.nit}-all` ? '#15803d' : '#475569',
                                  cursor: 'pointer',
                                }}
                                title="Copiar correo(s) al portapapeles"
                              >
                                {copiedKey === `${cust.nit}-all` ? <Check size={10} /> : <Copy size={10} />}
                                <span>{copiedKey === `${cust.nit}-all` ? 'Copiado' : 'Copiar'}</span>
                              </button>
                            </div>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                              {emailList.slice(0, 3).map((em) => (
                                <a
                                  key={em}
                                  href={`mailto:${em}`}
                                  style={{
                                    color: '#2563eb',
                                    fontWeight: 650,
                                    textDecoration: 'none',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    fontSize: 12,
                                  }}
                                  title={`Enviar correo a ${em}`}
                                >
                                  <Mail size={11} color="#64748b" />
                                  <span style={{ wordBreak: 'break-all' }}>{em}</span>
                                </a>
                              ))}
                              {emailList.length > 3 && (
                                <span style={{ fontSize: 10.5, color: '#64748b' }}>
                                  +{emailList.length - 3} correo(s) adicional(es)
                                </span>
                              )}
                            </div>

                            {responsable && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 5, color: '#475569', fontSize: 11.5 }}>
                                <User size={11} color="#64748b" />
                                <span>{responsable}</span>
                              </div>
                            )}
                            {telefono && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 5, color: '#16a34a', fontSize: 11.5, fontWeight: 600 }}>
                                <Phone size={11} />
                                <span>{telefono}</span>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                padding: '3px 8px',
                                borderRadius: 6,
                                backgroundColor: '#fff1f2',
                                color: '#be123c',
                                fontSize: 11.5,
                                fontWeight: 600,
                                border: '1px solid #fecdd3',
                              }}
                            >
                              <AlertCircle size={12} />
                              <span>Sin correo registrado</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => setEditingCustomer(cust)}
                              style={{
                                background: 'none',
                                border: 'none',
                                color: '#2563eb',
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: 'pointer',
                                textDecoration: 'underline',
                                padding: 0,
                              }}
                            >
                              + Registrar
                            </button>
                          </div>
                        )}
                      </td>

                      {/* 5b. Recordatorios Pendientes (estado === "P") */}
                      <td style={{ padding: '12px 14px', verticalAlign: 'top' }}>
                        {pendingReminders.length > 0 ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <button
                              type="button"
                              onClick={() => sisg && setRemindersModalCustomer({ customer: cust, enriched: sisg })}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                                alignSelf: 'flex-start',
                                padding: '3px 8px',
                                borderRadius: 6,
                                backgroundColor: '#fef3c7',
                                color: '#92400e',
                                border: '1px solid #fcd34d',
                                fontSize: 11,
                                fontWeight: 750,
                                cursor: 'pointer',
                              }}
                              title="Ver todos los recordatorios pendientes de este cliente"
                            >
                              <Bell size={11} />
                              <span>{pendingReminders.length} pendiente{pendingReminders.length > 1 ? 's' : ''}</span>
                            </button>
                            <div style={{ fontSize: 11.5, color: '#1e293b', fontWeight: 650 }}>
                              {pendingReminders[0].asunto}
                            </div>
                            <div style={{ fontSize: 10.5, color: '#64748b' }}>
                              {pendingReminders[0].fechaInicial || 'Sin fecha'} · {pendingReminders[0].claseSeguimiento}
                            </div>
                            {pendingReminders[0].observaciones && (
                              <div
                                style={{
                                  fontSize: 11,
                                  color: '#475569',
                                  display: '-webkit-box',
                                  WebkitLineClamp: 2,
                                  WebkitBoxOrient: 'vertical',
                                  overflow: 'hidden',
                                }}
                                title={pendingReminders[0].observaciones}
                              >
                                {pendingReminders[0].observaciones}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span style={{ fontSize: 11.5, color: '#94a3b8' }}>Sin pendientes</span>
                        )}
                      </td>

                      {/* 6. Acciones */}
                      <td style={{ padding: '12px 14px', textAlign: 'center', verticalAlign: 'middle' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <button
                            type="button"
                            className="button button-xs button-secondary"
                            onClick={() => setEditingCustomer(cust)}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, padding: '4px 8px' }}
                            title="Actualizar datos de tesorería"
                          >
                            <Edit3 size={12} />
                            <span>{hasEmail ? 'Editar' : 'Registrar'}</span>
                          </button>

                          <button
                            type="button"
                            className="button button-xs button-secondary"
                            onClick={() => setInspectingCustomer(cust)}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, padding: '4px 8px' }}
                            title="Ver facturas abiertas del cliente"
                          >
                            <Eye size={12} />
                            <span>Facturas</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* 5. FOOTER DE PAGINACIÓN */}
        {filteredCustomers.length > 0 && (
          <div
            style={{
              padding: '12px 20px',
              borderTop: '1px solid #e2e8f0',
              backgroundColor: '#fafbfc',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div style={{ fontSize: 13, color: '#64748b' }}>
              Mostrando{' '}
              <strong style={{ color: '#0f172a' }}>
                {(safeCurrentPage - 1) * pageSize + 1} -{' '}
                {Math.min(safeCurrentPage * pageSize, filteredCustomers.length)}
              </strong>{' '}
              de <strong style={{ color: '#0f172a' }}>{formatNumber(filteredCustomers.length)}</strong> clientes
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 12, color: '#64748b' }}>Por página:</span>
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  style={{
                    padding: '4px 8px',
                    borderRadius: 6,
                    border: '1px solid #cbd5e1',
                    fontSize: 12,
                    backgroundColor: '#ffffff',
                    color: '#334155',
                    fontWeight: 600,
                  }}
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="button button-xs button-secondary"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={safeCurrentPage <= 1}
                  style={{
                    padding: '5px 10px',
                    fontSize: 12,
                    opacity: safeCurrentPage <= 1 ? 0.5 : 1,
                    cursor: safeCurrentPage <= 1 ? 'not-allowed' : 'pointer',
                  }}
                >
                  « Anterior
                </button>

                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    color: '#334155',
                    padding: '0 6px',
                    minWidth: 60,
                    textAlign: 'center',
                  }}
                >
                  {safeCurrentPage} / {totalPages}
                </span>

                <button
                  type="button"
                  className="button button-xs button-secondary"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={safeCurrentPage >= totalPages}
                  style={{
                    padding: '5px 10px',
                    fontSize: 12,
                    opacity: safeCurrentPage >= totalPages ? 0.5 : 1,
                    cursor: safeCurrentPage >= totalPages ? 'not-allowed' : 'pointer',
                  }}
                >
                  Siguiente »
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* MODAL 1: EDITAR / REGISTRAR CONTACTO */}
      {editingCustomer && (
        <ClientContactModal
          customer={editingCustomer}
          existingContact={contacts[editingCustomer.nit] || null}
          currentUser={currentUser}
          onClose={() => setEditingCustomer(null)}
          onSaved={(updated) => {
            setContacts((prev) => ({
              ...prev,
              [updated.nit]: updated,
            }));
          }}
        />
      )}

      {/* MODAL 2: VER FACTURAS DEL CLIENTE */}
      {inspectingCustomer && (
        <CustomerInvoicesModal
          customer={inspectingCustomer}
          invoices={inspectingRecords}
          onClose={() => setInspectingCustomer(null)}
          onSelectInvoice={(rec) => {
            if (onSelectRecord) onSelectRecord(rec);
            setInspectingCustomer(null);
          }}
          onEditContact={() => {
            setEditingCustomer(inspectingCustomer);
            setInspectingCustomer(null);
          }}
        />
      )}
      {/* MODAL 3: VER RECORDATORIOS PENDIENTES (SISGerente estado === "P") */}
      {remindersModalCustomer && (
        <div
          className="modal-backdrop"
          onClick={() => setRemindersModalCustomer(null)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1200,
            padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: '#ffffff',
              borderRadius: 16,
              width: 'min(680px, 100%)',
              maxHeight: '85vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: '0 24px 60px rgba(15, 23, 42, 0.28)',
            }}
          >
            <div
              style={{
                padding: '16px 20px',
                borderBottom: '1px solid #e2e8f0',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                backgroundColor: '#fffbeb',
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#92400e', fontWeight: 800, fontSize: 14 }}>
                  <Bell size={16} />
                  <span>Recordatorios Pendientes (Estado P) · SISGerente</span>
                </div>
                <div style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>
                  <strong>{remindersModalCustomer.customer.empresa}</strong> · NIT {remindersModalCustomer.customer.nit}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRemindersModalCustomer(null)}
                style={{
                  background: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                  padding: 6,
                  cursor: 'pointer',
                  display: 'flex',
                }}
              >
                <X size={16} />
              </button>
            </div>

            <div style={{ padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
              {remindersModalCustomer.enriched.pendingReminders.map((rem, idx) => (
                <div
                  key={`${rem.fechaInicial}-${idx}`}
                  style={{
                    border: '1px solid #fde68a',
                    backgroundColor: '#fffdf7',
                    borderRadius: 10,
                    padding: '12px 14px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                    <span style={{ fontWeight: 800, color: '#0f172a', fontSize: 13.5 }}>{rem.asunto}</span>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '2px 8px',
                        borderRadius: 999,
                        backgroundColor: '#fef3c7',
                        color: '#92400e',
                      }}
                    >
                      {rem.claseSeguimiento} · {rem.fechaInicial || 'Sin fecha'}
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: 12.5, color: '#334155', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                    {rem.observaciones || 'Sin observaciones registradas.'}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
