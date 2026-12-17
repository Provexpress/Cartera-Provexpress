import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  Building2,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  Landmark,
  Loader2,
  Mail,
  Send,
  Sparkles,
  Terminal,
  User,
  X,
} from 'lucide-react';
import type { CarteraDataState, CustomerSummary, ExecutiveSummary, GroupSummary } from '../types';
import { acquireMailToken } from '../lib/auth';
import {
  OFFICIAL_SENDER_EMAIL,
  OFFICIAL_SENDER_NAME,
  sendMailViaGraph,
} from '../lib/emailSender';
import { generateCarteraExcel } from '../lib/excelGenerator';
import {
  buildCarteraEmailHtml,
  classifyClientInvoiceStatus,
  type CarteraEmailRole,
} from '../lib/carteraEmailTemplate';
import { formatCurrency, formatNumber } from '../lib/carteraApi';
import { useModalScrollLock } from '../lib/useModalScrollLock';
import { getCachedSisgerenteClients, normalizeNit } from '../lib/sisgerenteApi';

interface Props {
  carteraData: CarteraDataState;
  targetGroup?: GroupSummary;
  targetExecutive?: ExecutiveSummary;
  currentUserEmail?: string;
  onClose: () => void;
}

interface DispatchLogItem {
  id: string;
  time: string;
  roleLabel: string;
  toEmail: string;
  subject: string;
  success: boolean;
  httpStatus: number;
  error?: string;
}

const DEFAULT_TEST_EMAIL = 'especialista.preventa@provexpress.com.co';

export function EmailNotificationModal({
  carteraData,
  targetGroup,
  targetExecutive,
  onClose,
}: Props) {
  useModalScrollLock(true, onClose);

  // Elegir cliente de ejemplo rico (que idealmente tenga mora + por vencer + al día)
  const defaultRichCustomer = useMemo<CustomerSummary | undefined>(() => {
    const withBalance = carteraData.customersSummary.filter((c) => c.totalSaldo > 0);
    if (!withBalance.length) return undefined;
    let best = withBalance[0];
    let bestScore = -1;
    for (const cust of withBalance.slice(0, 80)) {
      const nit = normalizeNit(cust.nit);
      const recs = carteraData.records.filter((r) => r.Valor_Saldo > 0 && normalizeNit(r.Identificacion) === nit);
      let hasMora = false;
      let hasPorVencer = false;
      let hasAlDia = false;
      for (const r of recs) {
        const b = classifyClientInvoiceStatus(r).bucket;
        if (b === 'mora') hasMora = true;
        else if (b === 'por_vencer') hasPorVencer = true;
        else hasAlDia = true;
      }
      const score = (hasMora ? 4 : 0) + (hasPorVencer ? 4 : 0) + (hasAlDia ? 2 : 0) + (recs.length >= 3 && recs.length <= 20 ? 2 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = cust;
      }
    }
    return best;
  }, [carteraData.customersSummary, carteraData.records]);

  const sortedExecutives = useMemo(
    () =>
      [...carteraData.executivesSummary]
        .filter((e) => e.totalSaldo > 0)
        .sort((a, b) => b.totalSaldo - a.totalSaldo),
    [carteraData.executivesSummary]
  );

  const sortedGroups = useMemo(
    () => carteraData.groupsSummary.filter((g) => g.grupo >= 1 && g.grupo <= 4),
    [carteraData.groupsSummary]
  );

  const topCustomers = useMemo(
    () =>
      [...carteraData.customersSummary]
        .filter((c) => c.totalSaldo > 0)
        .sort((a, b) => b.totalSaldo - a.totalSaldo)
        .slice(0, 120),
    [carteraData.customersSummary]
  );

  // Rol activo en el diseñador/envío individual
  const [roleType, setRoleType] = useState<CarteraEmailRole>(() => {
    if (targetExecutive) return 'executive';
    if (targetGroup) return 'director';
    return 'executive';
  });

  // Selecciones reales para cada rol
  const [selectedClientNit, setSelectedClientNit] = useState<string>(defaultRichCustomer?.nit || '');
  const [selectedExecName, setSelectedExecName] = useState<string>(
    targetExecutive?.nombre || sortedExecutives[0]?.nombre || ''
  );
  const [selectedGroupNum, setSelectedGroupNum] = useState<number>(
    targetGroup?.grupo || sortedGroups[0]?.grupo || 1
  );

  // Correo de prueba (pre-diligenciado con especialista.preventa@provexpress.com.co)
  const [testEmail, setTestEmail] = useState<string>(DEFAULT_TEST_EMAIL);

  // Correo oficial editable para el envío individual
  const [customRecipientEmail, setCustomRecipientEmail] = useState<string>(() => {
    if (targetExecutive?.email) return targetExecutive.email;
    if (targetGroup?.directorEmail) return targetGroup.directorEmail;
    return 'c.estrategica@provexpress.com.co';
  });

  const [customNote, setCustomNote] = useState('');
  const [attachExcel, setAttachExcel] = useState(true);
  const [showPreview, setShowPreview] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [isSending4Tests, setIsSending4Tests] = useState(false);
  const [logs, setLogs] = useState<DispatchLogItem[]>([]);
  const [alertMessage, setAlertMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  const sisgerenteCache = useMemo(() => getCachedSisgerenteClients(), []);

  const selectedCustomer = useMemo(
    () =>
      carteraData.customersSummary.find((c) => c.nit === selectedClientNit) ||
      defaultRichCustomer,
    [carteraData.customersSummary, selectedClientNit, defaultRichCustomer]
  );

  const selectedExecutive = useMemo(
    () =>
      carteraData.executivesSummary.find((e) => e.nombre === selectedExecName) ||
      targetExecutive ||
      sortedExecutives[0],
    [carteraData.executivesSummary, selectedExecName, targetExecutive, sortedExecutives]
  );

  const selectedGroup = useMemo(
    () =>
      carteraData.groupsSummary.find((g) => g.grupo === selectedGroupNum) ||
      targetGroup ||
      sortedGroups[0],
    [carteraData.groupsSummary, selectedGroupNum, targetGroup, sortedGroups]
  );

  // Actualizar correo sugerido al cambiar rol o selección
  const syncDefaultRecipientForRole = (
    nextRole: CarteraEmailRole,
    cust?: CustomerSummary,
    exec?: ExecutiveSummary,
    grp?: GroupSummary
  ) => {
    if (nextRole === 'client' && cust) {
      const sisg = sisgerenteCache[normalizeNit(cust.nit)];
      setCustomRecipientEmail(sisg?.primaryEmail || cust.correoCliente || DEFAULT_TEST_EMAIL);
    } else if (nextRole === 'executive' && exec) {
      setCustomRecipientEmail(exec.email || DEFAULT_TEST_EMAIL);
    } else if (nextRole === 'director' && grp) {
      setCustomRecipientEmail(grp.directorEmail || DEFAULT_TEST_EMAIL);
    } else if (nextRole === 'gerencia') {
      setCustomRecipientEmail('rafael.novoa@provexpress.com.co');
    }
  };

  // Construir plantilla activa para vista previa en vivo (forWebPreview: true)
  const previewData = useMemo(() => {
    const recName =
      roleType === 'client'
        ? selectedCustomer?.empresa || 'Cliente'
        : roleType === 'executive'
        ? selectedExecutive?.nombre || 'Asesor Comercial'
        : roleType === 'director'
        ? selectedGroup?.directorNombre || 'Director Comercial'
        : 'Gerencia General · Provexpress SAS';

    return buildCarteraEmailHtml({
      recipientName: recName,
      recipientEmail: customRecipientEmail,
      role: roleType,
      carteraData,
      customerSummary: selectedCustomer,
      executiveSummary: selectedExecutive,
      groupSummary: selectedGroup,
      customNote,
      forWebPreview: true,
    });
  }, [
    roleType,
    selectedCustomer,
    selectedExecutive,
    selectedGroup,
    customRecipientEmail,
    carteraData,
    customNote,
  ]);

  // Helper para generar Excel filtrado por rol
  const buildExcelForRole = async (role: CarteraEmailRole): Promise<{ filename: string; base64: string } | undefined> => {
    if (!attachExcel) return undefined;
    try {
      if (role === 'client' && selectedCustomer) {
        const nit = normalizeNit(selectedCustomer.nit);
        const recs = carteraData.records.filter((r) => r.Valor_Saldo > 0 && normalizeNit(r.Identificacion) === nit);
        const excel = await generateCarteraExcel(
          carteraData,
          recs,
          `Estado_Cuenta_${selectedCustomer.empresa.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 30)}`
        );
        return { filename: excel.filename, base64: excel.base64 };
      }
      if (role === 'executive' && selectedExecutive) {
        const recs = carteraData.records.filter(
          (r) => r.Valor_Saldo > 0 && r.Nombre_Empleado.toLowerCase() === selectedExecutive.nombre.toLowerCase()
        );
        const excel = await generateCarteraExcel(
          carteraData,
          recs,
          `Cartera_Asesor_${selectedExecutive.nombre.replace(/\s+/g, '_')}`
        );
        return { filename: excel.filename, base64: excel.base64 };
      }
      if (role === 'director' && selectedGroup) {
        const recs = carteraData.records.filter((r) => r.Valor_Saldo > 0 && r.grupoNumero === selectedGroup.grupo);
        const excel = await generateCarteraExcel(
          carteraData,
          recs,
          `Cartera_Grupo_${selectedGroup.grupo}_${selectedGroup.directorNombre.replace(/\s+/g, '_')}`
        );
        return { filename: excel.filename, base64: excel.base64 };
      }
      const excel = await generateCarteraExcel(carteraData, carteraData.records, `Consolidado_Gerencia_Cartera`);
      return { filename: excel.filename, base64: excel.base64 };
    } catch (e) {
      console.warn('Aviso: no se pudo adjuntar Excel para rol', role, e);
      return undefined;
    }
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // 1. ENVIAR PAQUETE DE 4 PRUEBAS A especialista.preventa@provexpress.com.co
  //    (1 Cliente + 1 Asesor + 1 Director + 1 Gerencia)
  // ═══════════════════════════════════════════════════════════════════════════
  const handleSendAll4Tests = async () => {
    const cleanTestEmail = testEmail.trim();
    if (!cleanTestEmail || !cleanTestEmail.includes('@')) {
      setAlertMessage({ type: 'error', text: 'Ingresa un correo de prueba válido.' });
      return;
    }

    setIsSending4Tests(true);
    setAlertMessage({
      type: 'info',
      text: `Iniciando envío de los 4 modelos de prueba (Cliente, Asesor, Director y Gerencia) a ${cleanTestEmail}...`,
    });

    try {
      const token = await acquireMailToken();

      const testQueue: Array<{
        role: CarteraEmailRole;
        label: string;
        badge: string;
        recName: string;
      }> = [
        {
          role: 'client',
          label: '1/4 Cliente',
          badge: 'PRUEBA - CLIENTE',
          recName: selectedCustomer?.empresa || 'Cliente Ejemplo',
        },
        {
          role: 'executive',
          label: '2/4 Asesor',
          badge: 'PRUEBA - ASESOR',
          recName: selectedExecutive?.nombre || 'Asesor Ejemplo',
        },
        {
          role: 'director',
          label: '3/4 Director',
          badge: 'PRUEBA - DIRECTOR',
          recName: selectedGroup?.directorNombre || 'Director Grupo',
        },
        {
          role: 'gerencia',
          label: '4/4 Gerencia',
          badge: 'PRUEBA - GERENCIA',
          recName: 'Gerencia General · Provexpress SAS',
        },
      ];

      let okCount = 0;

      for (let i = 0; i < testQueue.length; i++) {
        const job = testQueue[i];
        const { subject, html } = buildCarteraEmailHtml({
          recipientName: job.recName,
          recipientEmail: cleanTestEmail,
          role: job.role,
          carteraData,
          customerSummary: selectedCustomer,
          executiveSummary: selectedExecutive,
          groupSummary: selectedGroup,
          customNote,
          forWebPreview: false,
          testBadgeLabel: job.badge,
        });

        const excelAttachment = await buildExcelForRole(job.role);

        const res = await sendMailViaGraph(token, {
          toEmail: cleanTestEmail,
          toName: `Especialista Preventa (${job.badge})`,
          subject,
          htmlBody: html,
          excelAttachment,
          senderEmail: OFFICIAL_SENDER_EMAIL,
          senderName: OFFICIAL_SENDER_NAME,
          category: 'prueba',
        });

        if (res.success) okCount += 1;

        setLogs((prev) => [
          ...prev,
          {
            id: `test4-${job.role}-${Date.now()}`,
            time: res.timestamp || new Date().toLocaleTimeString('es-CO', { hour12: false }),
            roleLabel: job.label,
            toEmail: cleanTestEmail,
            subject,
            success: res.success,
            httpStatus: res.httpStatus || (res.success ? 202 : 500),
            error: res.error,
          },
        ]);

        setTimeout(() => logEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
        if (i < testQueue.length - 1) {
          await new Promise((r) => setTimeout(r, 700));
        }
      }

      if (okCount === 4) {
        setAlertMessage({
          type: 'success',
          text: `¡4 de 4 correos de prueba enviados con éxito a ${cleanTestEmail}! Revisa tu bandeja para validar Cliente, Asesor, Director y Gerencia.`,
        });
      } else {
        setAlertMessage({
          type: 'error',
          text: `Se enviaron ${okCount} de 4 correos de prueba. Revisa el log inferior para ver el detalle.`,
        });
      }
    } catch (err: any) {
      setAlertMessage({
        type: 'error',
        text: err?.message || 'Error durante el envío de pruebas por Microsoft 365.',
      });
    } finally {
      setIsSending4Tests(false);
    }
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. ENVIAR CORREO INDIVIDUAL DEL ROL SELECCIONADO (PRUEBA U OFICIAL)
  // ═══════════════════════════════════════════════════════════════════════════
  const handleSendSingle = async (asTest: boolean) => {
    const destEmail = (asTest ? testEmail : customRecipientEmail).trim();
    if (!destEmail || !destEmail.includes('@')) {
      setAlertMessage({ type: 'error', text: 'Ingresa un correo de destino válido.' });
      return;
    }

    setIsSending(true);
    setAlertMessage(null);

    try {
      const token = await acquireMailToken();
      const recName =
        roleType === 'client'
          ? selectedCustomer?.empresa || 'Cliente'
          : roleType === 'executive'
          ? selectedExecutive?.nombre || 'Asesor Comercial'
          : roleType === 'director'
          ? selectedGroup?.directorNombre || 'Director Comercial'
          : 'Gerencia General · Provexpress SAS';

      const badgeMap: Record<CarteraEmailRole, string> = {
        client: 'PRUEBA - CLIENTE',
        executive: 'PRUEBA - ASESOR',
        director: 'PRUEBA - DIRECTOR',
        gerencia: 'PRUEBA - GERENCIA',
      };

      const { subject, html } = buildCarteraEmailHtml({
        recipientName: recName,
        recipientEmail: destEmail,
        role: roleType,
        carteraData,
        customerSummary: selectedCustomer,
        executiveSummary: selectedExecutive,
        groupSummary: selectedGroup,
        customNote,
        forWebPreview: false,
        testBadgeLabel: asTest ? badgeMap[roleType] : undefined,
      });

      const excelAttachment = await buildExcelForRole(roleType);

      const res = await sendMailViaGraph(token, {
        toEmail: destEmail,
        toName: recName,
        subject,
        htmlBody: html,
        excelAttachment,
        senderEmail: OFFICIAL_SENDER_EMAIL,
        senderName: OFFICIAL_SENDER_NAME,
        category: asTest ? 'prueba' : roleType === 'executive' ? 'comercial' : roleType === 'director' ? 'director' : 'gerencia',
      });

      setLogs((prev) => [
        ...prev,
        {
          id: `single-${Date.now()}`,
          time: res.timestamp || new Date().toLocaleTimeString('es-CO', { hour12: false }),
          roleLabel: asTest ? `Prueba ${roleType}` : `Oficial ${roleType}`,
          toEmail: destEmail,
          subject,
          success: res.success,
          httpStatus: res.httpStatus || (res.success ? 202 : 500),
          error: res.error,
        },
      ]);

      if (res.success) {
        setAlertMessage({
          type: 'success',
          text: `¡Correo enviado exitosamente a ${destEmail}!`,
        });
      } else {
        setAlertMessage({
          type: 'error',
          text: res.error || 'Error enviando el correo por Microsoft Graph.',
        });
      }
    } catch (err: any) {
      setAlertMessage({
        type: 'error',
        text: err?.message || 'Error inesperado durante el envío.',
      });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card modal-large"
        onClick={(e) => e.stopPropagation()}
        style={{ width: 'min(1160px, 96vw)', maxHeight: '92vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        {/* HEADER */}
        <div className="modal-header" style={{ padding: '16px 22px', borderBottom: '1px solid #e2e8f0' }}>
          <div className="modal-header-info">
            <div className="modal-badge-row">
              <span className="badge badge-primary">Microsoft 365 · Formato Oficial Remisiones</span>
              <span className="badge badge-neutral">Corte: {carteraData.fechaCorte}</span>
            </div>
            <h2 style={{ margin: '6px 0 2px', fontSize: 20 }}>
              Consola de Notificaciones de Cartera (Cliente · Asesor · Director · Gerencia)
            </h2>
            <p className="modal-subtitle" style={{ margin: 0 }}>
              Previsualiza y envía pruebas de los 4 modelos corporativos con archivo Excel adjunto.
            </p>
          </div>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Cerrar modal">
            <X size={20} />
          </button>
        </div>

        {/* BODY SCROLLABLE */}
        <div className="modal-body custom-scroll" style={{ overflowY: 'auto', padding: '16px 22px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* CAJA DESTACADA: PAQUETE DE 4 PRUEBAS A ESPECIALISTA PREVENTA */}
          <div
            style={{
              background: 'linear-gradient(135deg, #FFFBEB 0%, #FEF3C7 100%)',
              border: '1.5px solid #F59E0B',
              borderRadius: 14,
              padding: '14px 18px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div style={{ flex: '1 1 320px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#92400E', fontWeight: 850, fontSize: 13.5 }}>
                <Sparkles size={16} color="#D97706" />
                <span>Suite de Pruebas Completa (4 Modelos: Cliente + Asesor + Director + Gerencia)</span>
              </div>
              <div style={{ fontSize: 12, color: '#78350F', marginTop: 3 }}>
                Envía los 4 correos reales con su Excel adjunto a tu correo de prueba para validar exactamente cómo le llega a cada perfil:
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <input
                type="email"
                value={testEmail}
                onChange={(e) => setTestEmail(e.target.value)}
                placeholder="especialista.preventa@provexpress.com.co"
                style={{
                  width: 280,
                  padding: '8px 12px',
                  borderRadius: 9,
                  border: '1.5px solid #D97706',
                  backgroundColor: '#FFFFFF',
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: '#0F172A',
                }}
              />
              <button
                type="button"
                onClick={handleSendAll4Tests}
                disabled={isSending4Tests || isSending}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 7,
                  padding: '9px 16px',
                  borderRadius: 10,
                  border: 'none',
                  background: 'linear-gradient(135deg, #D97706, #B45309)',
                  color: '#FFFFFF',
                  fontSize: 12.5,
                  fontWeight: 800,
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(217, 119, 6, 0.3)',
                }}
              >
                {isSending4Tests ? (
                  <>
                    <Loader2 size={15} className="spinner" />
                    <span>Enviando 4 pruebas...</span>
                  </>
                ) : (
                  <>
                    <Sparkles size={15} />
                    <span>Enviar 4 Pruebas Ahora</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* SELECTOR DE 4 PERFILES */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            {(
              [
                {
                  id: 'client' as const,
                  title: '1. Cliente',
                  sub: 'Estado de cuenta: Al día, Por vencer y Mora',
                  icon: Building2,
                },
                {
                  id: 'executive' as const,
                  title: '2. Asesor Comercial',
                  sub: 'Formato Remisiones · Top clientes y cartera',
                  icon: User,
                },
                {
                  id: 'director' as const,
                  title: '3. Director de Grupo',
                  sub: 'Desempeño por asesor de su equipo',
                  icon: Briefcase,
                },
                {
                  id: 'gerencia' as const,
                  title: '4. Gerencia General',
                  sub: 'Consolidado compañía, grupos y edades',
                  icon: Landmark,
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = roleType === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setRoleType(tab.id);
                    syncDefaultRecipientForRole(tab.id, selectedCustomer, selectedExecutive, selectedGroup);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    padding: '11px 13px',
                    borderRadius: 12,
                    border: active ? '2px solid #003366' : '1px solid #cbd5e1',
                    backgroundColor: active ? '#EFF6FF' : '#FFFFFF',
                    textAlign: 'left',
                    cursor: 'pointer',
                    transition: 'all 0.14s ease',
                  }}
                >
                  <span
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 8,
                      backgroundColor: active ? '#003366' : '#f1f5f9',
                      color: active ? '#FFFFFF' : '#475569',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Icon size={15} />
                  </span>
                  <span>
                    <div style={{ fontSize: 12.5, fontWeight: 800, color: active ? '#003366' : '#0F172A' }}>
                      {tab.title}
                    </div>
                    <div style={{ fontSize: 10.5, color: '#64748B', marginTop: 2, lineHeight: 1.25 }}>
                      {tab.sub}
                    </div>
                  </span>
                </button>
              );
            })}
          </div>

          {/* CONTROLES CONTEXTUALES SEGÚN EL PERFIL SELECCIONADO */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
              gap: 12,
              padding: '12px 14px',
              backgroundColor: '#F8FAFC',
              borderRadius: 12,
              border: '1px solid #E2E8F0',
            }}
          >
            {roleType === 'client' && (
              <div>
                <label className="field-label" style={{ fontSize: 11.5 }}>Cliente de ejemplo / destino:</label>
                <select
                  className="input-text"
                  value={selectedCustomer?.nit || ''}
                  onChange={(e) => {
                    const nit = e.target.value;
                    setSelectedClientNit(nit);
                    const found = carteraData.customersSummary.find((c) => c.nit === nit);
                    syncDefaultRecipientForRole('client', found, selectedExecutive, selectedGroup);
                  }}
                >
                  {topCustomers.map((c) => (
                    <option key={c.nit} value={c.nit}>
                      {c.empresa} ({formatNumber(c.docCount)} fact. · {formatCurrency(c.totalSaldo)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {roleType === 'executive' && (
              <div>
                <label className="field-label" style={{ fontSize: 11.5 }}>Asesor Comercial:</label>
                <select
                  className="input-text"
                  value={selectedExecutive?.nombre || ''}
                  onChange={(e) => {
                    const name = e.target.value;
                    setSelectedExecName(name);
                    const found = carteraData.executivesSummary.find((x) => x.nombre === name);
                    syncDefaultRecipientForRole('executive', selectedCustomer, found, selectedGroup);
                  }}
                >
                  {sortedExecutives.map((ex) => (
                    <option key={ex.nombre} value={ex.nombre}>
                      {ex.nombre} ({formatNumber(ex.docCount)} fact. · {formatCurrency(ex.totalSaldo)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {roleType === 'director' && (
              <div>
                <label className="field-label" style={{ fontSize: 11.5 }}>Dirección de Grupo:</label>
                <select
                  className="input-text"
                  value={selectedGroup?.grupo || 1}
                  onChange={(e) => {
                    const num = Number(e.target.value);
                    setSelectedGroupNum(num);
                    const found = carteraData.groupsSummary.find((g) => g.grupo === num);
                    syncDefaultRecipientForRole('director', selectedCustomer, selectedExecutive, found);
                  }}
                >
                  {sortedGroups.map((g) => (
                    <option key={g.grupo} value={g.grupo}>
                      Grupo {g.grupo} · {g.directorNombre} ({formatCurrency(g.totalSaldo)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="field-label" style={{ fontSize: 11.5 }}>Correo Destino (Envío Oficial Individual):</label>
              <input
                type="email"
                className="input-text"
                value={customRecipientEmail}
                onChange={(e) => setCustomRecipientEmail(e.target.value)}
              />
            </div>

            <div>
              <label className="field-label" style={{ fontSize: 11.5 }}>Nota Adicional (Opcional):</label>
              <input
                type="text"
                className="input-text"
                placeholder="Ej: Priorizar recaudo de cartera >30d..."
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
              />
            </div>
          </div>

          {/* CHECKBOX EXCEL + TOGGLE PREVIEW */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <label className="checkbox-label" style={{ margin: 0 }}>
              <input
                type="checkbox"
                checked={attachExcel}
                onChange={(e) => setAttachExcel(e.target.checked)}
              />
              <FileSpreadsheet size={16} className="excel-icon" />
              <span style={{ fontSize: 12.5 }}>Adjuntar libro Excel filtrado al correo</span>
            </label>

            <button
              type="button"
              className="button button-sm button-secondary"
              onClick={() => setShowPreview((v) => !v)}
              style={{ fontSize: 12 }}
            >
              <Eye size={14} />
              <span>{showPreview ? 'Ocultar Vista Previa' : 'Ver Vista Previa del Correo'}</span>
            </button>
          </div>

          {/* VISTA PREVIA HTML EN VIVO */}
          {showPreview && (
            <div style={{ border: '1.5px solid #CBD5E1', borderRadius: 12, overflow: 'hidden', backgroundColor: '#F1F4F8' }}>
              <div
                style={{
                  padding: '8px 14px',
                  backgroundColor: '#003366',
                  color: '#FFFFFF',
                  fontSize: 12,
                  fontWeight: 700,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <span>Vista Previa · Asunto: {previewData.subject}</span>
                <span style={{ fontSize: 10.5, color: '#BFDBFE' }}>Formato Outlook / M365</span>
              </div>
              <iframe
                title="Vista previa del correo"
                srcDoc={previewData.html}
                style={{ width: '100%', height: 420, border: 'none', display: 'block', backgroundColor: '#F1F4F8' }}
              />
            </div>
          )}

          {/* FEEDBACK Y CONSOLA DE LOGS HTTP */}
          {alertMessage && (
            <div
              className={`send-feedback-box ${
                alertMessage.type === 'success' ? 'success' : alertMessage.type === 'error' ? 'error' : ''
              }`}
              style={
                alertMessage.type === 'info'
                  ? { backgroundColor: '#EFF6FF', color: '#1E40AF', border: '1px solid #BFDBFE' }
                  : undefined
              }
            >
              {alertMessage.type === 'success' ? (
                <CheckCircle2 size={18} />
              ) : alertMessage.type === 'error' ? (
                <AlertCircle size={18} />
              ) : (
                <Loader2 size={18} className="spinner" />
              )}
              <span>{alertMessage.text}</span>
            </div>
          )}

          {logs.length > 0 && (
            <div
              style={{
                backgroundColor: '#0F172A',
                color: '#E2E8F0',
                borderRadius: 10,
                padding: '10px 14px',
                fontFamily: 'monospace',
                fontSize: 11.5,
                maxHeight: 160,
                overflowY: 'auto',
              }}
              className="custom-scroll"
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#94A3B8', marginBottom: 6, fontWeight: 700 }}>
                <Terminal size={13} />
                <span>Log de Despacho Microsoft Graph (/me/sendMail)</span>
              </div>
              {logs.map((l) => (
                <div key={l.id} style={{ marginBottom: 4, color: l.success ? '#86EFAC' : '#FCA5A5' }}>
                  [{l.time}] HTTP {l.httpStatus} · <strong>{l.roleLabel}</strong> → {l.toEmail} · {l.subject}
                  {l.error ? ` — ERROR: ${l.error}` : ' ✓'}
                </div>
              ))}
              <div ref={logEndRef} />
            </div>
          )}
        </div>

        {/* FOOTER DE ACCIONES */}
        <div
          className="modal-footer"
          style={{
            padding: '12px 22px',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <button type="button" className="button button-secondary" onClick={onClose} disabled={isSending || isSending4Tests}>
            Cerrar
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => handleSendSingle(true)}
              disabled={isSending || isSending4Tests}
              style={{ borderColor: '#F59E0B', color: '#B45309', backgroundColor: '#FFFBEB', fontWeight: 700 }}
            >
              <Mail size={14} />
              <span>Enviar solo esta prueba ({roleType})</span>
            </button>

            <button
              type="button"
              className="button button-primary"
              onClick={() => handleSendSingle(false)}
              disabled={isSending || isSending4Tests}
              style={{ background: 'linear-gradient(135deg, #003366, #1E3A8A)' }}
            >
              {isSending ? (
                <>
                  <Loader2 size={15} className="spinner" />
                  <span>Enviando...</span>
                </>
              ) : (
                <>
                  <Send size={14} />
                  <span>Enviar Oficial a Destinatario</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
