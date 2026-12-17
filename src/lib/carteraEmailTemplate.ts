/**
 * Generador de Plantillas HTML Corporativas de Cartera (Formato Oficial Remisiones · Provexpress SAS).
 * Soporta los 4 perfiles completos (Outlook Desktop / Web / Móvil):
 * 1. 'executive' -> Asesor Comercial (avatar hombre/mujer, Top clientes con más facturas y cartera pendiente, sidebar motivacional)
 * 2. 'client'    -> Cliente Externo (Estado de Cuenta oficial: Al Día, Por Vencer ≤15d y En Mora + tabla detallada)
 * 3. 'director'  -> Director de Grupo (desempeño por asesor de su grupo + top oportunidades)
 * 4. 'gerencia'  -> Gerencia General (consolidado maestro por dirección comercial, edades y top clientes)
 */

import type { CarteraDataState, CarteraRecord, CustomerSummary, ExecutiveSummary, GroupSummary } from '../types';
import { formatCurrency, formatNumber, formatPercent } from './carteraApi';
import { ESTRUCTURA_COMERCIAL_2026, resolveCommercialOrDirector } from './commercialDirectory';
import {
  AVATAR_MAN_DATA_URI,
  AVATAR_WOMAN_DATA_URI,
  BANNER_PAGOS_DATA_URI,
  LOGO_PROVEXPRESS_DATA_URI,
} from './commercialEmailAssets';
import { normalizeNit } from './sisgerenteApi';

export type CarteraEmailRole = 'client' | 'executive' | 'director' | 'gerencia';

export interface EmailTemplateOptions {
  recipientName: string;
  recipientEmail: string;
  role: CarteraEmailRole;
  carteraData: CarteraDataState;
  groupSummary?: GroupSummary;
  executiveSummary?: ExecutiveSummary;
  customerSummary?: CustomerSummary;
  customNote?: string;
  forWebPreview?: boolean;
  testBadgeLabel?: string; // Ej: "PRUEBA - ASESOR"
}

function escapeHtml(value?: string | null): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatCutoffPretty(iso: string): string {
  if (!iso) return '';
  try {
    const [y, m, d] = iso.split('-');
    if (y && m && d) {
      const dateObj = new Date(Number(y), Number(m) - 1, Number(d));
      return dateObj.toLocaleDateString('es-CO', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });
    }
  } catch {
    // noop
  }
  return iso;
}

function resolveGender(nameOrEmail: string): 'M' | 'F' {
  const lower = (nameOrEmail || '').toLowerCase().trim();
  const exec = ESTRUCTURA_COMERCIAL_2026.ejecutivos[lower];
  if (exec) return exec.genero;
  const dir = ESTRUCTURA_COMERCIAL_2026.directores[lower];
  if (dir) return dir.genero;
  const resolved = resolveCommercialOrDirector(nameOrEmail);
  return resolved.genero || 'M';
}

function getAssets(forWebPreview: boolean, genero: 'M' | 'F') {
  const isFemale = genero === 'F';
  return {
    logoSrc: forWebPreview ? LOGO_PROVEXPRESS_DATA_URI : 'cid:logo_provexpress',
    bannerPagosSrc: forWebPreview ? BANNER_PAGOS_DATA_URI : 'cid:banner_pagos',
    avatarSrc: forWebPreview
      ? isFemale
        ? AVATAR_WOMAN_DATA_URI
        : AVATAR_MAN_DATA_URI
      : isFemale
      ? 'cid:avatar_woman'
      : 'cid:avatar_man',
    avatarAlt: isFemale ? 'Ejecutiva Comercial' : 'Ejecutivo Comercial',
  };
}

/**
 * Clasifica una factura para el cliente en:
 * - 'mora'       : diasVencimientoCalc > 0 (vencida)
 * - 'por_vencer' : no vencida y faltan <= 15 días para vencer
 * - 'al_dia'     : faltan > 15 días para vencer
 */
export function classifyClientInvoiceStatus(r: CarteraRecord): {
  bucket: 'mora' | 'por_vencer' | 'al_dia';
  daysUntilDue: number;
} {
  if (r.diasVencimientoCalc > 0) {
    return { bucket: 'mora', daysUntilDue: -r.diasVencimientoCalc };
  }
  // Calcular días hasta vencimiento desde Fecha_Vencimiento
  let daysUntilDue = Math.abs(r.diasVencimientoCalc || 0);
  if (r.Fecha_Vencimiento) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const due = new Date(String(r.Fecha_Vencimiento).split('T')[0] + 'T00:00:00');
    if (!isNaN(due.getTime())) {
      daysUntilDue = Math.round((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    }
  }
  if (daysUntilDue < 0) {
    return { bucket: 'mora', daysUntilDue };
  }
  if (daysUntilDue <= 15) {
    return { bucket: 'por_vencer', daysUntilDue };
  }
  return { bucket: 'al_dia', daysUntilDue };
}

function wrapEmailShell(title: string, innerContent: string): string {
  return `<!DOCTYPE html>
<html lang="es" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <title>${escapeHtml(title)}</title>
  <!--[if mso]>
  <style type="text/css">
    body, table, td, div, p, a { font-family: Arial, sans-serif !important; }
  </style>
  <![endif]-->
  <style type="text/css">
    body, table, td, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
    table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
    img { -ms-interpolation-mode: bicubic; border: 0; outline: none; text-decoration: none; }
    body { margin: 0; padding: 0; width: 100% !important; background-color: #F1F4F8; font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif; }
    @media only screen and (max-width: 920px) {
      .main-card { width: 100% !important; border-radius: 0 !important; }
      .stack-col { display: block !important; width: 100% !important; padding-right: 0 !important; }
      .kpi-cell { display: inline-block !important; width: 48% !important; margin-bottom: 8px !important; }
    }
  </style>
</head>
<body style="margin: 0; padding: 24px 0; background-color: #F1F4F8;">
  <table role="presentation" class="main-card" width="960" align="center" border="0" cellpadding="0" cellspacing="0" style="width: 960px; margin: 0 auto; background-color: #FFFFFF; border-radius: 16px; overflow: hidden; border: 1.5px solid #E2E8F0; box-shadow: 0 4px 20px rgba(15, 23, 42, 0.05);">
    <tr>
      <td style="padding: 24px 28px;">
        ${innerContent}
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function renderCustomNoteBanner(customNote?: string): string {
  if (!customNote?.trim()) return '';
  return `
  <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #EFF6FF; border: 1px solid #BFDBFE; border-left: 4px solid #003366; border-radius: 8px; padding: 11px 16px; margin-bottom: 16px;">
    <tr>
      <td style="font-size: 12px; color: #1E3A8A; line-height: 1.45; font-family: 'Segoe UI', Arial, sans-serif;">
        <strong>Nota del equipo de Cartera:</strong> ${escapeHtml(customNote)}
      </td>
    </tr>
  </table>`;
}

function renderExcelAttachmentBanner(filename: string, detailText: string): string {
  return `
  <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #F8FAFC; border: 1.5px solid #E2E8F0; border-radius: 12px; padding: 12px 18px; margin-top: 14px; margin-bottom: 14px;">
    <tr>
      <td width="38" valign="middle" align="center" style="padding-right: 12px;">
        <div style="background-color: #107C41; color: #FFFFFF; width: 32px; height: 32px; border-radius: 8px; text-align: center; line-height: 32px; font-size: 16px; font-weight: 900;">
          📊
        </div>
      </td>
      <td valign="middle">
        <div style="font-size: 12px; font-weight: 800; color: #0F172A; font-family: 'Segoe UI', Arial, sans-serif;">
          📎 Archivo adjunto: ${escapeHtml(filename)}
        </div>
        <div style="font-size: 11px; color: #475569; font-family: 'Segoe UI', Arial, sans-serif; margin-top: 2px;">
          ${detailText}
        </div>
      </td>
    </tr>
  </table>`;
}

function renderInternalFooter(): string {
  return `
  <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #F8FAFC; border: 1.5px solid #E2E8F0; border-radius: 14px; padding: 16px 22px; margin-top: 16px;">
    <tr>
      <td width="38" valign="middle" align="center" style="padding-right: 12px;">
        <div style="font-size: 28px; line-height: 1; color: #1E3A8A;">💙</div>
      </td>
      <td valign="middle">
        <div style="font-size: 12px; color: #475569; font-family: 'Segoe UI', Arial, sans-serif;">
          Gracias por tu compromiso y gestión oportuna de cartera.
        </div>
        <div style="font-size: 13.5px; font-weight: 850; color: #1E3A8A; font-family: 'Segoe UI', Arial, sans-serif; margin-top: 2px;">
          ¡Sigamos construyendo resultados juntos! · Provexpress S.A.S.
        </div>
      </td>
      <td width="55" align="right" valign="middle">
        <div style="background-color: #003366; color: #FFFFFF; width: 42px; height: 32px; border-radius: 8px; text-align: center; line-height: 32px; font-size: 18px;">
          ✉
        </div>
      </td>
    </tr>
  </table>`;
}

// ═════════════════════════════════════════════════════════════════════════════
// 1. PLANTILLA ASESOR COMERCIAL (FORMATO EXACTO REMISIONES)
// ═════════════════════════════════════════════════════════════════════════════
function buildExecutiveEmail(options: EmailTemplateOptions): { subject: string; html: string } {
  const { carteraData, executiveSummary, recipientName, customNote, forWebPreview = false, testBadgeLabel } = options;

  // Resolver registros del asesor
  const execName = executiveSummary?.nombre || recipientName;
  const execRecords = carteraData.records.filter(
    (r) => r.Valor_Saldo > 0 && r.Nombre_Empleado.toLowerCase().trim() === execName.toLowerCase().trim()
  );
  const totalCount = execRecords.length;
  const totalSaldo = execRecords.reduce((s, r) => s + r.Valor_Saldo, 0);
  const totalVencido = execRecords.filter((r) => r.estaVencida).reduce((s, r) => s + r.Valor_Saldo, 0);
  const totalCorriente = totalSaldo - totalVencido;
  const pctAlDia = totalSaldo > 0 ? Math.round((totalCorriente / totalSaldo) * 100) : 100;
  const pctVencido = totalSaldo > 0 ? (totalVencido / totalSaldo) * 100 : 0;

  // Agrupar por cliente (Top clientes con más facturas y mayor cartera pendiente)
  const byClient = new Map<
    string,
    {
      nit: string;
      empresa: string;
      docs: number;
      alDia: number;
      porVencer: number;
      mora: number;
      total: number;
      maxMoraDias: number;
    }
  >();

  for (const r of execRecords) {
    const nit = normalizeNit(r.Identificacion) || r.Empresa;
    const entry = byClient.get(nit) || {
      nit: r.Identificacion,
      empresa: r.Empresa,
      docs: 0,
      alDia: 0,
      porVencer: 0,
      mora: 0,
      total: 0,
      maxMoraDias: 0,
    };
    const cls = classifyClientInvoiceStatus(r);
    entry.docs += 1;
    entry.total += r.Valor_Saldo;
    if (cls.bucket === 'mora') {
      entry.mora += r.Valor_Saldo;
      entry.maxMoraDias = Math.max(entry.maxMoraDias, r.diasVencimientoCalc);
    } else if (cls.bucket === 'por_vencer') {
      entry.porVencer += r.Valor_Saldo;
    } else {
      entry.alDia += r.Valor_Saldo;
    }
    byClient.set(nit, entry);
  }

  const allClients = Array.from(byClient.values());
  // Ordenar priorizando cartera vencida y mayor saldo total / más facturas
  const topClients = [...allClients]
    .sort((a, b) => b.total - a.total || b.docs - a.docs)
    .slice(0, 6);

  const topMayorValor = [...execRecords].sort((a, b) => b.Valor_Saldo - a.Valor_Saldo)[0] || null;
  const topMayorMora =
    [...execRecords].filter((r) => r.diasVencimientoCalc > 0).sort((a, b) => b.diasVencimientoCalc - a.diasVencimientoCalc)[0] ||
    null;

  const genero = resolveGender(executiveSummary?.email || execName);
  const { logoSrc, avatarSrc, avatarAlt } = getAssets(forWebPreview, genero);
  const formattedCutoff = formatCutoffPretty(carteraData.fechaCorte);

  const clientRowsHtml =
    topClients.length === 0
      ? `<tr><td colspan="6" style="padding: 20px; text-align: center; color: #64748B; font-size: 12.5px;">¡Excelente! No tienes facturas pendientes en este corte.</td></tr>`
      : topClients
          .map((c, idx) => {
            const bg = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
            let badgeBg = '#DCFCE7';
            let badgeText = '#15803D';
            let badgeLabel = 'Al día';
            if (c.maxMoraDias > 30) {
              badgeBg = '#FEE2E2';
              badgeText = '#B91C1C';
              badgeLabel = `Mora ${c.maxMoraDias}d`;
            } else if (c.maxMoraDias > 0) {
              badgeBg = '#FEF3C7';
              badgeText = '#B45309';
              badgeLabel = `Mora ${c.maxMoraDias}d`;
            } else if (c.porVencer > 0) {
              badgeBg = '#E0F2FE';
              badgeText = '#0369A1';
              badgeLabel = 'Por vencer';
            }

            return `
            <tr style="background-color: ${bg}; border-bottom: 1px solid #E2E8F0;">
              <td style="padding: 9px 10px; font-family: 'Segoe UI', Arial, sans-serif;">
                <div style="font-weight: 800; color: #0F172A; font-size: 12px;">${escapeHtml(c.empresa)}</div>
                <div style="font-size: 10px; color: #64748B;">NIT ${escapeHtml(c.nit)}</div>
              </td>
              <td style="padding: 9px 8px; text-align: center; font-weight: 800; color: #1E3A8A; font-size: 12.5px;">
                ${formatNumber(c.docs)}
              </td>
              <td style="padding: 9px 8px; text-align: right; font-weight: 600; color: #15803D; font-size: 11.5px;">
                ${formatCurrency(c.alDia + c.porVencer)}
              </td>
              <td style="padding: 9px 8px; text-align: right; font-weight: 800; color: ${c.mora > 0 ? '#B91C1C' : '#94A3B8'}; font-size: 11.5px;">
                ${formatCurrency(c.mora)}
              </td>
              <td style="padding: 9px 10px; text-align: right; font-weight: 850; color: #003366; font-size: 12px;">
                ${formatCurrency(c.total)}
              </td>
              <td style="padding: 9px 8px; text-align: center;">
                <span style="display: inline-block; padding: 3px 8px; border-radius: 999px; font-size: 10px; font-weight: 700; background-color: ${badgeBg}; color: ${badgeText}; white-space: nowrap;">
                  ${badgeLabel}
                </span>
              </td>
            </tr>`;
          })
          .join('');

  const inner = `
    <!-- 1. ENCABEZADO ESTILO REMISIONES: LOGO + SALUDO + AVATAR + CARD GESTIÓN -->
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-bottom: 18px;">
      <tr>
        <td width="155" valign="middle" align="left" style="padding-right: 16px;">
          <img src="${logoSrc}" width="140" height="106" style="display: block; border: 0; width: 140px; height: auto;" alt="Provexpress" />
        </td>
        <td valign="middle" style="padding-right: 12px;">
          <div style="font-size: 14.5px; color: #475569; font-weight: 600;">
            Hola, <strong style="color: #0F172A; font-size: 16px;">${escapeHtml(execName)}</strong>
          </div>
          <h1 style="margin: 3px 0 6px 0; font-size: 23px; font-weight: 900; color: #0F172A; line-height: 1.15; letter-spacing: -0.02em;">
            Tu cartera comercial lista para<br>
            convertirse en <span style="color: #16A34A;">recaudo efectivo</span>
          </h1>
          <p style="margin: 0; font-size: 12px; color: #475569; line-height: 1.35; max-width: 390px;">
            Aquí tienes el top de tus clientes con más facturas y saldo pendiente al corte del <strong>${formattedCutoff}</strong> para priorizar tu seguimiento de cobro.
          </p>
          <p style="margin: 5px 0 0 0; font-size: 12px; color: #0F172A; font-weight: 700;">
            Cada recaudo a tiempo fortalece tu relación comercial y <span style="color: #16A34A;">cumple nuestras metas</span>.
          </p>
        </td>
        <td width="180" valign="bottom" align="center" style="padding-right: 10px;">
          <img src="${avatarSrc}" width="170" style="display: block; border: 0; width: 170px; height: auto; margin: 0 auto;" alt="${avatarAlt}" />
        </td>
        <td width="125" valign="middle" align="right">
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFFFF; border: 1.5px solid #E2E8F0; border-radius: 14px; padding: 14px 8px; width: 120px; text-align: center;">
            <tr>
              <td align="center">
                <div style="background-color: #16A34A; color: #FFFFFF; width: 26px; height: 26px; border-radius: 50%; font-size: 14px; font-weight: 900; line-height: 26px; margin: 0 auto 8px auto;">✓</div>
                <div style="font-size: 12px; font-weight: 700; color: #1E293B; line-height: 1.3;">
                  Tu gestión<br>hace la<br><strong style="color: #16A34A; font-size: 13px;">diferencia.</strong>
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    ${renderCustomNoteBanner(customNote)}

    <!-- 2. CUERPO EN 2 COLUMNAS (71% IZQUIERDA / 29% SIDEBAR DERECHA) -->
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0">
      <tr>
        <td width="71%" valign="top" style="padding-right: 18px;" class="stack-col">
          <!-- 3 TARJETAS KPI -->
          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-bottom: 16px;">
            <tr>
              <td width="31%" valign="top" class="kpi-cell" style="padding-right: 8px;">
                <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFFFF; border: 1.5px solid #E2E8F0; border-radius: 12px; padding: 11px 10px; height: 92px;">
                  <tr>
                    <td width="30" valign="top"><div style="background-color: #003366; width: 28px; height: 28px; border-radius: 50%; text-align: center; line-height: 28px; font-size: 13px; color: #FFFFFF;">📄</div></td>
                    <td valign="top" style="padding-left: 6px; font-size: 10.5px; color: #475569; font-weight: 600;">Facturas abiertas<br>({${allClients.length}} clientes)</td>
                  </tr>
                  <tr>
                    <td colspan="2" valign="bottom" style="padding-top: 6px; font-size: 22px; font-weight: 900; color: #003366;">${formatNumber(totalCount)}</td>
                  </tr>
                </table>
              </td>
              <td width="36%" valign="top" class="kpi-cell" style="padding-right: 8px;">
                <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFFFF; border: 1.5px solid #E2E8F0; border-radius: 12px; padding: 11px 10px; height: 92px;">
                  <tr>
                    <td width="30" valign="top"><div style="background-color: #15803D; width: 28px; height: 28px; border-radius: 50%; text-align: center; line-height: 28px; font-size: 14px; font-weight: 900; color: #FFFFFF;">$</div></td>
                    <td valign="top" style="padding-left: 6px; font-size: 10.5px; color: #475569; font-weight: 600;">Cartera total<br>pendiente</td>
                  </tr>
                  <tr>
                    <td colspan="2" valign="bottom" style="padding-top: 6px; font-size: 16.5px; font-weight: 900; color: #15803D;">${formatCurrency(totalSaldo)}</td>
                  </tr>
                </table>
              </td>
              <td width="33%" valign="top" class="kpi-cell">
                <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFFFF; border: 1.5px solid ${totalVencido > 0 ? '#FECACA' : '#BBF7D0'}; border-radius: 12px; padding: 11px 10px; height: 92px;">
                  <tr>
                    <td width="30" valign="top"><div style="background-color: ${totalVencido > 0 ? '#B91C1C' : '#16A34A'}; width: 28px; height: 28px; border-radius: 50%; text-align: center; line-height: 28px; font-size: 13px; color: #FFFFFF;">⏱</div></td>
                    <td valign="top" style="padding-left: 6px; font-size: 10.5px; color: #475569; font-weight: 600;">En mora<br>(${formatPercent(pctVencido)})</td>
                  </tr>
                  <tr>
                    <td colspan="2" valign="bottom" style="padding-top: 6px; font-size: 16.5px; font-weight: 900; color: ${totalVencido > 0 ? '#B91C1C' : '#15803D'};">${formatCurrency(totalVencido)}</td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>

          <!-- TÍTULO TABLA TOP CLIENTES -->
          <div style="margin-bottom: 8px;">
            <span style="font-size: 14.5px; font-weight: 850; color: #0F172A;">Top Clientes con Cartera Pendiente &amp; Más Facturas</span>
            <span style="color: #D97706; font-size: 14px; margin-left: 4px;">☆</span>
            <span style="font-size: 11px; color: #64748B; margin-left: 8px;">Prioriza seguimiento en saldos en mora.</span>
          </div>

          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="border: 1px solid #CBD5E1; border-radius: 10px; overflow: hidden; border-collapse: separate; border-spacing: 0;">
            <thead>
              <tr bgcolor="#003366" style="background-color: #003366; color: #FFFFFF;">
                <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 10px; text-align: left; font-size: 11px; font-weight: 700;">Cliente / NIT</th>
                <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 8px; text-align: center; font-size: 11px; font-weight: 700;">Fact.</th>
                <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 8px; text-align: right; font-size: 11px; font-weight: 700;">Al Día</th>
                <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 8px; text-align: right; font-size: 11px; font-weight: 700;">En Mora</th>
                <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 10px; text-align: right; font-size: 11px; font-weight: 700;">Saldo Total</th>
                <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 8px; text-align: center; font-size: 11px; font-weight: 700;">Estado</th>
              </tr>
            </thead>
            <tbody style="background-color: #FFFFFF;">
              ${clientRowsHtml}
            </tbody>
          </table>
        </td>

        <!-- SIDEBAR DERECHA (29%) -->
        <td width="29%" valign="top" class="stack-col">
          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFFFF; border: 1.5px solid #E2E8F0; border-radius: 14px; padding: 14px; margin-bottom: 12px;">
            <tr>
              <td>
                <div style="font-size: 14px; font-weight: 850; color: #166534; margin-bottom: 6px;">★ Cada recaudo cuenta</div>
                <div style="font-size: 11.5px; color: #475569; margin-bottom: 8px;">Acompañar a tus clientes nos ayuda a:</div>
                <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="font-size: 11px; color: #334155;">
                  <tr><td width="16" valign="top" style="padding-bottom: 6px; color: #16A34A; font-weight: 900;">✓</td><td style="padding-bottom: 6px;">Evitar bloqueos de cupo y despachos.</td></tr>
                  <tr><td width="16" valign="top" style="padding-bottom: 6px; color: #16A34A; font-weight: 900;">✓</td><td style="padding-bottom: 6px;">Cumplir la meta semanal de recaudo y bono.</td></tr>
                  <tr><td width="16" valign="top" style="padding-bottom: 6px; color: #16A34A; font-weight: 900;">✓</td><td style="padding-bottom: 6px;">Mantener un flujo de caja sano para crecer.</td></tr>
                </table>
                <div style="font-size: 12px; font-weight: 800; color: #166534; margin-top: 6px;">¡Sigamos logrando grandes cosas juntos! ♡</div>
              </td>
            </tr>
          </table>

          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFFFF; border: 1.5px solid #E2E8F0; border-radius: 14px; padding: 14px;">
            <tr>
              <td>
                <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-bottom: 6px;">
                  <tr>
                    <td style="font-size: 13px; font-weight: 850; color: #1E3A8A;">🎯 Salud de tu Cartera</td>
                    <td align="right" style="font-size: 18px;">🏆</td>
                  </tr>
                </table>
                <div style="font-size: 10.5px; color: #475569; line-height: 1.35; margin-bottom: 8px;">
                  Porcentaje de tu cartera actualmente al día (corriente):
                </div>
                <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-bottom: 6px;">
                  <tr>
                    <td style="padding-right: 8px;">
                      <div style="background-color: #E5E7EB; border-radius: 999px; height: 9px; width: 100%; overflow: hidden;">
                        <div style="background-color: #16A34A; height: 9px; width: ${Math.max(4, pctAlDia)}%; border-radius: 999px;"></div>
                      </div>
                    </td>
                    <td width="38" align="right" style="font-size: 12.5px; font-weight: 850; color: #0F172A;">${pctAlDia}%</td>
                  </tr>
                </table>
                <div style="font-size: 11px; color: #334155; font-weight: 700;">¡Vamos por más recaudo esta semana! 💪</div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    <!-- 3. TOP OPORTUNIDADES (MAYOR VALOR Y MAYOR MORA) -->
    ${
      topMayorValor || topMayorMora
        ? `
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFFFF; border: 1.5px solid #E2E8F0; border-radius: 12px; padding: 14px 18px; margin-top: 14px;">
      ${
        topMayorValor
          ? `
      <tr>
        <td width="38" valign="middle" align="center" style="padding-right: 10px; font-size: 24px;">🏆</td>
        <td valign="middle">
          <div style="font-size: 10px; font-weight: 700; color: #15803D; text-transform: uppercase;">Factura de mayor valor pendiente</div>
          <div style="font-size: 14px; font-weight: 900; color: #003366;">${escapeHtml(topMayorValor.Prefijo)} ${topMayorValor.Numero} · ${escapeHtml(topMayorValor.Empresa)}</div>
        </td>
        <td align="right" valign="middle">
          <div style="font-size: 15px; font-weight: 900; color: #15803D;">${formatCurrency(topMayorValor.Valor_Saldo)}</div>
          <div style="font-size: 10px; color: #64748B;">${topMayorValor.estaVencida ? `${topMayorValor.diasVencimientoCalc} días vencida` : 'Corriente'}</div>
        </td>
      </tr>`
          : ''
      }
      ${
        topMayorMora
          ? `
      <tr><td colspan="3" style="padding: 8px 0;"><div style="border-top: 1px dashed #E2E8F0; height: 1px;"></div></td></tr>
      <tr>
        <td width="38" valign="middle" align="center" style="padding-right: 10px; font-size: 24px;">⏳</td>
        <td valign="middle">
          <div style="font-size: 10px; font-weight: 700; color: #B91C1C; text-transform: uppercase;">Prioridad urgente por mayor mora</div>
          <div style="font-size: 14px; font-weight: 900; color: #003366;">${escapeHtml(topMayorMora.Prefijo)} ${topMayorMora.Numero} · ${escapeHtml(topMayorMora.Empresa)}</div>
        </td>
        <td align="right" valign="middle">
          <div style="font-size: 15px; font-weight: 900; color: #B91C1C;">${formatCurrency(topMayorMora.Valor_Saldo)}</div>
          <div style="font-size: 10.5px; font-weight: 700; color: #B91C1C;">${topMayorMora.diasVencimientoCalc} días de mora</div>
        </td>
      </tr>`
          : ''
      }
    </table>`
        : ''
    }

    ${renderExcelAttachmentBanner(
      `Cartera_Asesor_${execName.replace(/\s+/g, '_')}.xlsx`,
      `Se adjunta el detalle completo de tus <strong>${formatNumber(totalCount)}</strong> facturas pendientes (${formatCurrency(totalSaldo)}) distribuidas en <strong>${allClients.length}</strong> clientes.`
    )}

    ${renderInternalFooter()}
  `.replace('{${allClients.length}}', String(allClients.length));

  const prefix = testBadgeLabel ? `[${testBadgeLabel}] ` : '';
  const subject = `${prefix}Tu Cartera Comercial Pendiente · ${execName} · Corte ${carteraData.fechaCorte}`;
  return { subject, html: wrapEmailShell(subject, inner) };
}

// ═════════════════════════════════════════════════════════════════════════════
// 2. PLANTILLA CLIENTE (ESTADO DE CUENTA: AL DÍA · POR VENCER · EN MORA)
// ═════════════════════════════════════════════════════════════════════════════
function buildClientEmail(options: EmailTemplateOptions): { subject: string; html: string } {
  const { carteraData, customerSummary, recipientName, customNote, forWebPreview = false, testBadgeLabel } = options;

  const targetNit = customerSummary ? normalizeNit(customerSummary.nit) : '';
  const clientRecords = targetNit
    ? carteraData.records.filter((r) => r.Valor_Saldo > 0 && normalizeNit(r.Identificacion) === targetNit)
    : [];

  const empresa = customerSummary?.empresa || clientRecords[0]?.Empresa || recipientName;
  const nitLabel = customerSummary
    ? `${customerSummary.nit}${customerSummary.dv ? `-${customerSummary.dv}` : ''}`
    : clientRecords[0]?.Identificacion || '';
  const asesor = customerSummary?.comercial || clientRecords[0]?.Nombre_Empleado || 'Equipo Comercial Provexpress';

  let saldoTotal = 0;
  let saldoAlDia = 0;
  let countAlDia = 0;
  let saldoPorVencer = 0;
  let countPorVencer = 0;
  let saldoMora = 0;
  let countMora = 0;

  const classified = clientRecords.map((r) => {
    const cls = classifyClientInvoiceStatus(r);
    saldoTotal += r.Valor_Saldo;
    if (cls.bucket === 'mora') {
      saldoMora += r.Valor_Saldo;
      countMora += 1;
    } else if (cls.bucket === 'por_vencer') {
      saldoPorVencer += r.Valor_Saldo;
      countPorVencer += 1;
    } else {
      saldoAlDia += r.Valor_Saldo;
      countAlDia += 1;
    }
    return { record: r, ...cls };
  });

  // Ordenar: En Mora (mayor mora primero) -> Por Vencer (más próxima primero) -> Al Día
  classified.sort((a, b) => {
    const prio = { mora: 0, por_vencer: 1, al_dia: 2 };
    if (prio[a.bucket] !== prio[b.bucket]) return prio[a.bucket] - prio[b.bucket];
    return a.daysUntilDue - b.daysUntilDue;
  });

  const visibleInvoices = classified.slice(0, 25);
  const remainingCount = classified.length - visibleInvoices.length;
  const { logoSrc, bannerPagosSrc } = getAssets(forWebPreview, 'M');
  const formattedCutoff = formatCutoffPretty(carteraData.fechaCorte);

  const rowsHtml =
    visibleInvoices.length === 0
      ? `<tr><td colspan="4" style="padding: 22px; text-align: center; color: #15803D; font-weight: 700;">Actualmente su cuenta se encuentra al día sin facturas pendientes.</td></tr>`
      : visibleInvoices
          .map(({ record: r, bucket, daysUntilDue }, idx) => {
            const bg = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
            let badgeBg = '#DCFCE7';
            let badgeColor = '#15803D';
            let badgeText = `Al día (vence en ${daysUntilDue}d)`;
            if (bucket === 'mora') {
              badgeBg = '#FEE2E2';
              badgeColor = '#B91C1C';
              badgeText = `En mora · ${r.diasVencimientoCalc} días`;
            } else if (bucket === 'por_vencer') {
              badgeBg = '#FEF3C7';
              badgeColor = '#B45309';
              badgeText = daysUntilDue === 0 ? 'Vence hoy' : `Por vencer · ${daysUntilDue} días`;
            }

            const fEmision = r.Fecha_Emision ? r.Fecha_Emision.split('T')[0] : '—';
            const fVenc = r.Fecha_Vencimiento ? r.Fecha_Vencimiento.split('T')[0] : '—';

            return `
            <tr style="background-color: ${bg}; border-bottom: 1px solid #E2E8F0;">
              <td style="padding: 10px 14px; font-family: 'Segoe UI', Arial, sans-serif;">
                <div style="font-weight: 850; color: #003366; font-size: 13px;">${escapeHtml(r.Prefijo)} ${r.Numero}</div>
                <div style="font-size: 10.5px; color: #64748B; margin-top: 1px;">${escapeHtml(r.Tipo_Documento || 'Factura Venta')}</div>
                <div style="font-size: 10.5px; color: #475569; margin-top: 2px;">Emisión: ${fEmision} &nbsp;·&nbsp; Vence: <strong>${fVenc}</strong></div>
              </td>
              <td style="padding: 10px 10px; text-align: center; font-size: 11.5px; color: #475569;">
                ${r.Plazo_Pago || 0} días
              </td>
              <td style="padding: 10px 10px; text-align: center;">
                <span style="display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 10.5px; font-weight: 750; background-color: ${badgeBg}; color: ${badgeColor}; white-space: nowrap;">
                  ${badgeText}
                </span>
              </td>
              <td style="padding: 10px 14px; text-align: right; font-weight: 850; color: ${bucket === 'mora' ? '#B91C1C' : '#0F172A'}; font-size: 13px; white-space: nowrap;">
                ${formatCurrency(r.Valor_Saldo)}
              </td>
            </tr>`;
          })
          .join('');

  const inner = `
    <!-- 1. TÍTULO SUPERIOR Y CABECERA FORMAL ESTILO ESTADO DE CUENTA -->
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="border-bottom: 2px solid #003366; padding-bottom: 16px; margin-bottom: 18px;">
      <tr>
        <td valign="top" width="56%">
          <div style="font-size: 24px; font-weight: 900; color: #003366; letter-spacing: -0.02em; margin-bottom: 10px;">
            Estado de cuenta
          </div>
          <div style="font-size: 11px; font-weight: 700; color: #64748B; text-transform: uppercase; letter-spacing: 0.04em;">
            Señores
          </div>
          <div style="font-size: 16px; font-weight: 850; color: #0F172A; margin-top: 2px;">
            ${escapeHtml(empresa)}
          </div>
          ${
            nitLabel
              ? `<div style="font-size: 12px; color: #475569; margin-top: 2px;">NIT: <strong>${escapeHtml(nitLabel)}</strong></div>`
              : ''
          }
        </td>
        <td valign="top" width="44%" align="right">
          <img src="${logoSrc}" width="136" style="display: block; border: 0; width: 136px; height: auto; margin-left: auto; margin-bottom: 6px;" alt="Provexpress S.A.S." />
          <div style="font-size: 13.5px; font-weight: 850; color: #003366;">Provexpress S.A.S.</div>
          <div style="font-size: 11.5px; color: #475569;">NIT: <strong>900.800.595-8</strong></div>
          <div style="font-size: 11.5px; color: #475569;">Fecha de corte: <strong>${formattedCutoff}</strong></div>
        </td>
      </tr>
    </table>

    ${renderCustomNoteBanner(customNote)}

    <!-- 2. 4 TARJETAS RESUMEN DE ESTADO DE CUENTA (TOTAL · AL DÍA · POR VENCER · MORA) -->
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-bottom: 18px;">
      <tr>
        <td width="25%" valign="top" class="kpi-cell" style="padding-right: 8px;">
          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #F8FAFC; border: 1.5px solid #CBD5E1; border-radius: 12px; padding: 12px; text-align: center;">
            <tr><td style="font-size: 11px; font-weight: 800; color: #003366; text-transform: uppercase;">Total Cartera</td></tr>
            <tr><td style="font-size: 16.5px; font-weight: 900; color: #003366; padding-top: 6px;">${formatCurrency(saldoTotal)}</td></tr>
            <tr><td style="font-size: 10.5px; color: #64748B; padding-top: 2px;">${formatNumber(classified.length)} facturas abiertas</td></tr>
          </table>
        </td>
        <td width="25%" valign="top" class="kpi-cell" style="padding-right: 8px;">
          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #F0FDF4; border: 1.5px solid #BBF7D0; border-radius: 12px; padding: 12px; text-align: center;">
            <tr><td style="font-size: 11px; font-weight: 800; color: #166534; text-transform: uppercase;">Al Día (&gt; 15 días)</td></tr>
            <tr><td style="font-size: 16.5px; font-weight: 900; color: #15803D; padding-top: 6px;">${formatCurrency(saldoAlDia)}</td></tr>
            <tr><td style="font-size: 10.5px; color: #166534; padding-top: 2px;">${formatNumber(countAlDia)} facturas corrientes</td></tr>
          </table>
        </td>
        <td width="25%" valign="top" class="kpi-cell" style="padding-right: 8px;">
          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFBEB; border: 1.5px solid #FDE68A; border-radius: 12px; padding: 12px; text-align: center;">
            <tr><td style="font-size: 11px; font-weight: 800; color: #92400E; text-transform: uppercase;">Por Vencer (≤ 15d)</td></tr>
            <tr><td style="font-size: 16.5px; font-weight: 900; color: #B45309; padding-top: 6px;">${formatCurrency(saldoPorVencer)}</td></tr>
            <tr><td style="font-size: 10.5px; color: #92400E; padding-top: 2px;">${formatNumber(countPorVencer)} para programar</td></tr>
          </table>
        </td>
        <td width="25%" valign="top" class="kpi-cell">
          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: ${saldoMora > 0 ? '#FEF2F2' : '#F8FAFC'}; border: 1.5px solid ${saldoMora > 0 ? '#FECACA' : '#E2E8F0'}; border-radius: 12px; padding: 12px; text-align: center;">
            <tr><td style="font-size: 11px; font-weight: 800; color: ${saldoMora > 0 ? '#991B1B' : '#64748B'}; text-transform: uppercase;">Total Vencido</td></tr>
            <tr><td style="font-size: 16.5px; font-weight: 900; color: ${saldoMora > 0 ? '#B91C1C' : '#64748B'}; padding-top: 6px;">${formatCurrency(saldoMora)}</td></tr>
            <tr><td style="font-size: 10.5px; color: ${saldoMora > 0 ? '#991B1B' : '#64748B'}; padding-top: 2px;">${formatNumber(countMora)} facturas en mora</td></tr>
          </table>
        </td>
      </tr>
    </table>

    <!-- 3. DEPARTAMENTO DE CARTERA (CONTACTOS DIRECTOS PROVEXPRESS) -->
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 12px; padding: 14px 18px; margin-bottom: 18px;">
      <tr>
        <td colspan="3" style="padding-bottom: 10px; border-bottom: 1px solid #E2E8F0;">
          <strong style="font-size: 13.5px; color: #003366;">Departamento de Cartera</strong>
          <span style="font-size: 12px; color: #475569; margin-left: 10px;">Teléfono: <strong>601 518 5099</strong></span>
        </td>
      </tr>
      <tr>
        <td width="34%" valign="top" style="padding-top: 10px; padding-right: 10px;">
          <div style="font-size: 12.5px; font-weight: 800; color: #0F172A;">Carolina Sánchez</div>
          <div style="font-size: 11px; color: #475569; margin-top: 2px;">Extensión: <strong>413</strong></div>
          <div style="font-size: 11.5px; margin-top: 2px;">
            <a href="mailto:carolina.sanchez@provexpress.com.co" style="color: #003366; text-decoration: underline;">carolina.sanchez@provexpress.com.co</a>
          </div>
        </td>
        <td width="34%" valign="top" style="padding-top: 10px; padding-right: 10px;">
          <div style="font-size: 12.5px; font-weight: 800; color: #0F172A;">Wilmer Yesid Gualteros</div>
          <div style="font-size: 11px; color: #475569; margin-top: 2px;">Extensión: <strong>419</strong></div>
          <div style="font-size: 11.5px; margin-top: 2px;">
            <a href="mailto:cartera@provexpress.com.co" style="color: #003366; text-decoration: underline;">cartera@provexpress.com.co</a>
          </div>
        </td>
        <td width="32%" valign="top" style="padding-top: 10px;">
          <div style="font-size: 11px; font-weight: 700; color: #64748B; text-transform: uppercase;">Asesor Comercial</div>
          <div style="font-size: 12.5px; font-weight: 800; color: #0F172A; margin-top: 2px;">${escapeHtml(asesor)}</div>
          <div style="font-size: 11px; color: #475569; margin-top: 2px;">Soporte y gestión comercial</div>
        </td>
      </tr>
    </table>

    <!-- 4. TABLA DE DOCUMENTOS PENDIENTES -->
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="border: 1px solid #CBD5E1; border-radius: 10px; overflow: hidden; border-collapse: separate; border-spacing: 0;">
      <thead>
        <tr bgcolor="#003366" style="background-color: #003366; color: #FFFFFF;">
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 11px 14px; text-align: left; font-size: 12px; font-weight: 700;">Documento</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 11px 10px; text-align: center; font-size: 12px; font-weight: 700;">Plazo</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 11px 10px; text-align: center; font-size: 12px; font-weight: 700;">Estado</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 11px 14px; text-align: right; font-size: 12px; font-weight: 700;">Saldo ($ COP)</th>
        </tr>
      </thead>
      <tbody style="background-color: #FFFFFF;">
        ${rowsHtml}
      </tbody>
    </table>

    <!-- BLOQUE DESTACADO TOTAL DEUDA (ESTILO ESTADO DE CUENTA) -->
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-top: 10px; margin-bottom: 14px;">
      <tr>
        <td align="right">
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" style="border-collapse: collapse;">
            <tr>
              <td style="padding: 9px 16px; font-size: 13.5px; font-weight: 800; color: #0F172A;">Total Deuda:</td>
              <td bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 20px; border-radius: 8px; font-size: 15.5px; font-weight: 900; text-align: right; white-space: nowrap;">
                ${formatCurrency(saldoTotal)}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
    ${
      remainingCount > 0
        ? `<div style="font-size: 11px; color: #64748B; margin-bottom: 12px;">* Se muestran las 25 facturas prioritarias. Las <strong>${remainingCount}</strong> facturas adicionales se encuentran en el Excel adjunto.</div>`
        : ''
    }

    <!-- 5. BANNER OFICIAL DE MEDIOS DE PAGO PROVEXPRESS (BBVA · BANCOLOMBIA · BOGOTÁ · BRE-B · WOMPI · PSE · BOLD · QR) -->
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-top: 14px; margin-bottom: 10px;">
      <tr>
        <td align="center">
          <a href="https://checkout.wompi.co/l/VPOS_rCVLvY" target="_blank" style="text-decoration: none; display: block;">
            <img src="${bannerPagosSrc}" width="900" style="display: block; width: 100%; max-width: 900px; height: auto; border-radius: 12px; border: 0;" alt="Medios de pago Provexpress SAS: BBVA 0833024771, Bancolombia 69875586709, Banco de Bogotá 500021126, Bre-B 0041004623, Wompi, PSE, Bold y Código QR" />
          </a>
        </td>
      </tr>
      <tr>
        <td align="center" style="padding-top: 10px;">
          <a href="https://checkout.wompi.co/l/VPOS_rCVLvY" target="_blank" style="display: inline-block; background-color: #003366; color: #FFFFFF; text-decoration: none; padding: 9px 20px; border-radius: 8px; font-size: 12.5px; font-weight: 800;">
            💳 Pagar en línea por Wompi / PSE →
          </a>
          <div style="font-size: 11px; color: #475569; margin-top: 8px; line-height: 1.45;">
            <strong>Cuentas Corrientes Provexpress S.A.S. (NIT 900.800.595-8):</strong>
            BBVA No. <strong>0833024771</strong> &nbsp;·&nbsp;
            Bancolombia No. <strong>69875586709</strong> &nbsp;·&nbsp;
            Banco de Bogotá No. <strong>500021126</strong> &nbsp;·&nbsp;
            Llave Bre-B: <strong>0041004623</strong>
          </div>
          <div style="font-size: 11px; margin-top: 4px;">
            Link de pago Wompi: <a href="https://checkout.wompi.co/l/VPOS_rCVLvY" target="_blank" style="color: #1E40AF; text-decoration: underline;">https://checkout.wompi.co/l/VPOS_rCVLvY</a>
          </div>
        </td>
      </tr>
    </table>

    ${renderExcelAttachmentBanner(
      `Estado_Cuenta_${empresa.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 35)}.xlsx`,
      `Adjuntamos el archivo Excel con el detalle completo de sus documentos pendientes para facilitar su conciliación contable.`
    )}

    <!-- 6. NOTA INFORMATIVA Y PIE DE PÁGINA FORMAL -->
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="border-top: 1px solid #E2E8F0; padding-top: 14px; margin-top: 12px;">
      <tr>
        <td style="font-size: 11.5px; color: #475569; line-height: 1.55;">
          La información contenida en este correo está basada en los registros de nuestra base de datos. Si tiene alguna duda o inquietud con alguno de los valores o documentos aquí expresados, por favor no dude en comunicarse con el Departamento de Cartera (<strong>601 518 5099 Ext. 413 / 419</strong>) para que su consulta sea atendida de inmediato.<br/>
          <strong>Por favor, si usted ya realizó el pago, envíenos el soporte de transferencia a cartera@provexpress.com.co y carolina.sanchez@provexpress.com.co.</strong>
        </td>
      </tr>
    </table>

    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; border-radius: 10px; padding: 12px 18px; margin-top: 14px;">
      <tr>
        <td style="font-size: 11.5px; color: #E2E8F0;">
          <strong style="color: #FFFFFF;">Provexpress S.A.S.</strong> · NIT 900.800.595-8 · Departamento de Cartera y Tesorería
        </td>
        <td align="right" style="font-size: 11px; color: #BFDBFE;">
          Tel: 601 518 5099 · Bogotá D.C., Colombia
        </td>
      </tr>
    </table>
  `;

  const prefix = testBadgeLabel ? `[${testBadgeLabel}] ` : '';
  const subject = `${prefix}Estado de Cuenta Cartera Provexpress S.A.S. · ${empresa} · Corte ${carteraData.fechaCorte}`;
  return { subject, html: wrapEmailShell(subject, inner) };
}

// ═════════════════════════════════════════════════════════════════════════════
// 3. PLANTILLA DIRECTOR DE GRUPO (FORMATO EXACTO REMISIONES DIRECTOR)
// ═════════════════════════════════════════════════════════════════════════════
function buildDirectorEmail(options: EmailTemplateOptions): { subject: string; html: string } {
  const { carteraData, groupSummary, recipientName, customNote, forWebPreview = false, testBadgeLabel } = options;

  const targetGroup =
    groupSummary ||
    carteraData.groupsSummary.find((g) => g.grupo === 1) ||
    carteraData.groupsSummary[0];

  const groupNum = targetGroup?.grupo ?? 1;
  const directorName = targetGroup?.directorNombre || recipientName;
  const groupRecords = carteraData.records.filter((r) => r.Valor_Saldo > 0 && r.grupoNumero === groupNum);
  const groupExecs = carteraData.executivesSummary
    .filter((e) => e.grupo === groupNum)
    .sort((a, b) => b.totalVencido - a.totalVencido || b.totalSaldo - a.totalSaldo);

  const totalCount = groupRecords.length;
  const totalSaldo = groupRecords.reduce((s, r) => s + r.Valor_Saldo, 0);
  const totalVencido = groupRecords.filter((r) => r.estaVencida).reduce((s, r) => s + r.Valor_Saldo, 0);
  const pctVencido = totalSaldo > 0 ? (totalVencido / totalSaldo) * 100 : 0;

  const topMayorValor = [...groupRecords].sort((a, b) => b.Valor_Saldo - a.Valor_Saldo)[0] || null;
  const topMayorMora =
    [...groupRecords].filter((r) => r.diasVencimientoCalc > 0).sort((a, b) => b.diasVencimientoCalc - a.diasVencimientoCalc)[0] ||
    null;

  const genero = resolveGender(targetGroup?.directorEmail || directorName);
  const { logoSrc, avatarSrc, avatarAlt } = getAssets(forWebPreview, genero);
  const formattedCutoff = formatCutoffPretty(carteraData.fechaCorte);

  const execRowsHtml = groupExecs
    .map((ex, idx) => {
      const bg = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
      let badgeBg = '#DCFCE7';
      let badgeColor = '#15803D';
      let badgeLabel = 'Al día ✓';
      if (ex.porcentajeVencido >= 35) {
        badgeBg = '#FEE2E2';
        badgeColor = '#B91C1C';
        badgeLabel = 'Atención prioritaria';
      } else if (ex.totalVencido > 0) {
        badgeBg = '#DBEAFE';
        badgeColor = '#1E3A8A';
        badgeLabel = 'En gestión';
      }

      return `
      <tr style="background-color: ${bg}; border-bottom: 1px solid #E2E8F0;">
        <td style="padding: 9px 12px; font-weight: 750; color: #1E293B; font-size: 12px;">
          ${escapeHtml(ex.nombre)}
          ${ex.email ? `<div style="font-size: 10px; font-weight: 400; color: #64748B;">${escapeHtml(ex.email)}</div>` : ''}
        </td>
        <td style="padding: 9px 8px; text-align: center; font-weight: 700; color: #0F172A; font-size: 12px;">${formatNumber(ex.docCount)}</td>
        <td style="padding: 9px 8px; text-align: center; color: #475569; font-size: 12px;">${formatNumber(ex.clientesCount)}</td>
        <td style="padding: 9px 10px; text-align: right; color: #15803D; font-weight: 700; font-size: 12px;">${formatCurrency(ex.totalCorriente)}</td>
        <td style="padding: 9px 10px; text-align: right; color: ${ex.totalVencido > 0 ? '#B91C1C' : '#94A3B8'}; font-weight: 800; font-size: 12px;">${formatCurrency(ex.totalVencido)}</td>
        <td style="padding: 9px 12px; text-align: right; color: #003366; font-weight: 850; font-size: 12.5px;">${formatCurrency(ex.totalSaldo)}</td>
        <td style="padding: 9px 8px; text-align: center;">
          <span style="display: inline-block; padding: 3px 8px; border-radius: 999px; font-size: 10px; font-weight: 700; background-color: ${badgeBg}; color: ${badgeColor}; white-space: nowrap;">${badgeLabel}</span>
        </td>
      </tr>`;
    })
    .join('');

  const inner = `
    <!-- 1. ENCABEZADO DIRECTOR -->
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-bottom: 18px;">
      <tr>
        <td width="155" valign="middle" align="left" style="padding-right: 16px;">
          <img src="${logoSrc}" width="140" style="display: block; border: 0; width: 140px; height: auto;" alt="Provexpress" />
        </td>
        <td valign="middle" style="padding-right: 12px;">
          <div style="font-size: 14.5px; color: #475569; font-weight: 600;">
            Hola, <strong style="color: #0F172A; font-size: 16px;">${escapeHtml(directorName)}</strong> 👋
          </div>
          <h1 style="margin: 3px 0 6px 0; font-size: 23px; font-weight: 900; color: #0F172A; line-height: 1.15;">
            Cartera de tu equipo lista para<br>
            acelerar el <span style="color: #16A34A;">recaudo del Grupo ${groupNum}</span>
          </h1>
          <p style="margin: 0; font-size: 12px; color: #475569; line-height: 1.35; max-width: 400px;">
            Consolidado de cartera abierta y vencimientos de tus asesores al corte del <strong>${formattedCutoff}</strong> para acompañar, priorizar y cumplir las metas del equipo.
          </p>
        </td>
        <td width="180" valign="bottom" align="center" style="padding-right: 10px;">
          <img src="${avatarSrc}" width="170" style="display: block; border: 0; width: 170px; height: auto; margin: 0 auto;" alt="${avatarAlt}" />
        </td>
        <td width="130" valign="middle" align="right">
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFFFF; border: 1.5px solid #E2E8F0; border-radius: 14px; padding: 14px 10px; width: 124px; text-align: center;">
            <tr>
              <td align="center">
                <div style="background-color: #003366; color: #FFFFFF; width: 28px; height: 28px; border-radius: 50%; font-size: 14px; line-height: 28px; margin: 0 auto 8px auto;">👔</div>
                <div style="font-size: 11.5px; font-weight: 700; color: #1E293B; line-height: 1.3;">
                  Tu liderazgo<br>hace la<br><strong style="color: #003366; font-size: 12.5px;">diferencia.</strong>
                </div>
                <div style="margin-top: 6px; padding-top: 6px; border-top: 1px dashed #E2E8F0; font-size: 9.5px; font-weight: 800; color: #2563EB; text-transform: uppercase;">
                  Grupo ${groupNum}
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    ${renderCustomNoteBanner(customNote)}

    <!-- 2. FILA DE 4 KPIS DEL GRUPO -->
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-bottom: 18px;">
      <tr>
        <td width="22%" valign="top" class="kpi-cell" style="padding-right: 8px;">
          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFFFF; border: 1.5px solid #E2E8F0; border-radius: 12px; padding: 11px 10px; height: 88px;">
            <tr><td style="font-size: 10.5px; color: #475569; font-weight: 600;">Asesores con cartera</td></tr>
            <tr><td style="font-size: 22px; font-weight: 900; color: #312E81; padding-top: 6px;">${groupExecs.length}</td></tr>
          </table>
        </td>
        <td width="22%" valign="top" class="kpi-cell" style="padding-right: 8px;">
          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFFFF; border: 1.5px solid #E2E8F0; border-radius: 12px; padding: 11px 10px; height: 88px;">
            <tr><td style="font-size: 10.5px; color: #475569; font-weight: 600;">Facturas abiertas</td></tr>
            <tr><td style="font-size: 22px; font-weight: 900; color: #003366; padding-top: 6px;">${formatNumber(totalCount)}</td></tr>
          </table>
        </td>
        <td width="28%" valign="top" class="kpi-cell" style="padding-right: 8px;">
          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFFFF; border: 1.5px solid #E2E8F0; border-radius: 12px; padding: 11px 10px; height: 88px;">
            <tr><td style="font-size: 10.5px; color: #475569; font-weight: 600;">Saldo total del grupo</td></tr>
            <tr><td style="font-size: 17px; font-weight: 900; color: #15803D; padding-top: 6px;">${formatCurrency(totalSaldo)}</td></tr>
          </table>
        </td>
        <td width="28%" valign="top" class="kpi-cell">
          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFFFF; border: 1.5px solid #FECACA; border-radius: 12px; padding: 11px 10px; height: 88px;">
            <tr><td style="font-size: 10.5px; color: #991B1B; font-weight: 600;">Cartera en mora (${formatPercent(pctVencido)})</td></tr>
            <tr><td style="font-size: 17px; font-weight: 900; color: #B91C1C; padding-top: 6px;">${formatCurrency(totalVencido)}</td></tr>
          </table>
        </td>
      </tr>
    </table>

    <!-- 3. TABLA DE DESEMPEÑO POR ASESOR COMERCIAL -->
    <div style="font-size: 14.5px; font-weight: 850; color: #1E293B; margin-bottom: 8px;">
      📋 Desempeño y Cartera por Asesor Comercial (Grupo ${groupNum})
    </div>
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="border: 1px solid #CBD5E1; border-radius: 10px; overflow: hidden; border-collapse: separate; border-spacing: 0; margin-bottom: 16px;">
      <thead>
        <tr bgcolor="#003366" style="background-color: #003366; color: #FFFFFF;">
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 10px 12px; text-align: left; font-size: 11px; font-weight: 700;">Ejecutivo Comercial</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 10px 8px; text-align: center; font-size: 11px; font-weight: 700;">Facturas</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 10px 8px; text-align: center; font-size: 11px; font-weight: 700;">Clientes</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 10px 10px; text-align: right; font-size: 11px; font-weight: 700;">Al Día</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 10px 10px; text-align: right; font-size: 11px; font-weight: 700;">En Mora</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 10px 12px; text-align: right; font-size: 11px; font-weight: 700;">Saldo Total</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 10px 8px; text-align: center; font-size: 11px; font-weight: 700;">Estado</th>
        </tr>
      </thead>
      <tbody>${execRowsHtml}</tbody>
    </table>

    <!-- 4. TOP OPORTUNIDADES DEL GRUPO -->
    ${
      topMayorValor || topMayorMora
        ? `
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFFFF; border: 1.5px solid #E2E8F0; border-radius: 12px; padding: 14px 18px;">
      ${
        topMayorValor
          ? `
      <tr>
        <td width="38" align="center" style="font-size: 24px; padding-right: 10px;">🏆</td>
        <td>
          <div style="font-size: 10px; font-weight: 700; color: #15803D; text-transform: uppercase;">Mayor valor pendiente del grupo</div>
          <div style="font-size: 14px; font-weight: 900; color: #003366;">${escapeHtml(topMayorValor.Prefijo)} ${topMayorValor.Numero} · ${escapeHtml(topMayorValor.Empresa)}</div>
          <div style="font-size: 11px; color: #64748B;">Asesor: ${escapeHtml(topMayorValor.Nombre_Empleado)}</div>
        </td>
        <td align="right"><strong style="font-size: 15px; color: #15803D;">${formatCurrency(topMayorValor.Valor_Saldo)}</strong></td>
      </tr>`
          : ''
      }
      ${
        topMayorMora
          ? `
      <tr><td colspan="3" style="padding: 8px 0;"><div style="border-top: 1px dashed #E2E8F0; height: 1px;"></div></td></tr>
      <tr>
        <td width="38" align="center" style="font-size: 24px; padding-right: 10px;">⏳</td>
        <td>
          <div style="font-size: 10px; font-weight: 700; color: #B91C1C; text-transform: uppercase;">Mayor mora del grupo (${topMayorMora.diasVencimientoCalc} días)</div>
          <div style="font-size: 14px; font-weight: 900; color: #003366;">${escapeHtml(topMayorMora.Prefijo)} ${topMayorMora.Numero} · ${escapeHtml(topMayorMora.Empresa)}</div>
          <div style="font-size: 11px; color: #64748B;">Asesor: ${escapeHtml(topMayorMora.Nombre_Empleado)}</div>
        </td>
        <td align="right"><strong style="font-size: 15px; color: #B91C1C;">${formatCurrency(topMayorMora.Valor_Saldo)}</strong></td>
      </tr>`
          : ''
      }
    </table>`
        : ''
    }

    ${renderExcelAttachmentBanner(
      `Cartera_Grupo_${groupNum}_${directorName.replace(/\s+/g, '_')}.xlsx`,
      `Se adjunta el libro Excel con las <strong>${formatNumber(totalCount)}</strong> facturas abiertas de tu Grupo ${groupNum} (${formatCurrency(totalSaldo)}).`
    )}

    ${renderInternalFooter()}
  `;

  const prefix = testBadgeLabel ? `[${testBadgeLabel}] ` : '';
  const subject = `${prefix}Consolidado de Cartera · Dirección Grupo ${groupNum} (${directorName}) · Corte ${carteraData.fechaCorte}`;
  return { subject, html: wrapEmailShell(subject, inner) };
}

// ═════════════════════════════════════════════════════════════════════════════
// 4. PLANTILLA GERENCIA GENERAL (FORMATO EXACTO REMISIONES GERENCIA)
// ═════════════════════════════════════════════════════════════════════════════
function buildGerenciaEmail(options: EmailTemplateOptions): { subject: string; html: string } {
  const { carteraData, recipientName, customNote, forWebPreview = false, testBadgeLabel } = options;

  const { logoSrc, avatarSrc } = getAssets(forWebPreview, 'M');
  const formattedCutoff = formatCutoffPretty(carteraData.fechaCorte);

  const groupsRowsHtml = carteraData.groupsSummary
    .map((g, idx) => {
      const bg = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
      const pctCompany = carteraData.totalSaldo > 0 ? (g.totalSaldo / carteraData.totalSaldo) * 100 : 0;
      const badgeColor = g.porcentajeVencido >= 35 ? '#B91C1C' : g.porcentajeVencido >= 20 ? '#B45309' : '#15803D';
      const badgeBg = g.porcentajeVencido >= 35 ? '#FEE2E2' : g.porcentajeVencido >= 20 ? '#FEF3C7' : '#DCFCE7';

      return `
      <tr style="background-color: ${bg}; border-bottom: 1px solid #E2E8F0;">
        <td style="padding: 9px 12px; font-weight: 800; color: #0F172A; font-size: 12px;">
          <span style="display: inline-block; width: 22px; height: 20px; line-height: 20px; text-align: center; border-radius: 5px; background-color: #003366; color: #FFFFFF; font-size: 10px; margin-right: 6px;">
            ${g.grupo === 0 ? 'CE' : `G${g.grupo}`}
          </span>
          ${escapeHtml(g.directorNombre)}
        </td>
        <td style="padding: 9px 8px; text-align: center; font-weight: 700; font-size: 12px;">${formatNumber(g.docCount)}</td>
        <td style="padding: 9px 10px; text-align: right; color: #15803D; font-weight: 700; font-size: 12px;">${formatCurrency(g.totalCorriente)}</td>
        <td style="padding: 9px 10px; text-align: right; color: #B91C1C; font-weight: 800; font-size: 12px;">${formatCurrency(g.totalVencido)}</td>
        <td style="padding: 9px 8px; text-align: center;">
          <span style="display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 10.5px; font-weight: 750; background-color: ${badgeBg}; color: ${badgeColor};">
            ${formatPercent(g.porcentajeVencido)}
          </span>
        </td>
        <td style="padding: 9px 12px; text-align: right; font-weight: 850; color: #003366; font-size: 12.5px;">
          ${formatCurrency(g.totalSaldo)}
          <div style="font-size: 10px; font-weight: 600; color: #64748B;">${pctCompany.toFixed(1)}% total</div>
        </td>
      </tr>`;
    })
    .join('');

  const agingRowsHtml = carteraData.agingBreakdown
    .map(
      (a, idx) => `
      <tr style="background-color: ${idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC'}; border-bottom: 1px solid #E2E8F0;">
        <td style="padding: 8px 12px; font-size: 12px; font-weight: 700; color: #1E293B;">
          <span style="display: inline-block; width: 9px; height: 9px; border-radius: 50%; background-color: ${a.color}; margin-right: 7px;"></span>
          ${escapeHtml(a.label)}
        </td>
        <td style="padding: 8px 10px; text-align: center; font-size: 12px; color: #475569;">${formatNumber(a.count)}</td>
        <td style="padding: 8px 12px; text-align: right; font-size: 12px; font-weight: 800; color: #0F172A;">${formatCurrency(a.totalValor)}</td>
        <td style="padding: 8px 12px; text-align: right; font-size: 12px; font-weight: 700; color: #475569;">${formatPercent(a.percentage)}</td>
      </tr>`
    )
    .join('');

  const top5CustomersHtml = carteraData.customersSummary
    .slice(0, 5)
    .map(
      (c, idx) => `
      <tr style="background-color: ${idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC'}; border-bottom: 1px solid #E2E8F0;">
        <td style="padding: 8px 12px; font-size: 12px;">
          <strong style="color: #0F172A;">${escapeHtml(c.empresa)}</strong>
          <div style="font-size: 10px; color: #64748B;">NIT ${escapeHtml(c.nit)} · Asesor: ${escapeHtml(c.comercial)}</div>
        </td>
        <td style="padding: 8px 10px; text-align: center; font-weight: 700; font-size: 12px;">${formatNumber(c.docCount)}</td>
        <td style="padding: 8px 12px; text-align: right; font-weight: 800; color: #B91C1C; font-size: 12px;">${formatCurrency(c.totalVencido)}</td>
        <td style="padding: 8px 12px; text-align: right; font-weight: 850; color: #003366; font-size: 12px;">${formatCurrency(c.totalSaldo)}</td>
      </tr>`
    )
    .join('');

  const inner = `
    <!-- 1. ENCABEZADO GERENCIA -->
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-bottom: 18px;">
      <tr>
        <td width="155" valign="middle" align="left" style="padding-right: 16px;">
          <img src="${logoSrc}" width="140" style="display: block; border: 0; width: 140px; height: auto;" alt="Provexpress" />
        </td>
        <td valign="middle" style="padding-right: 12px;">
          <div style="font-size: 14px; color: #475569; font-weight: 600;">
            Hola, <strong style="color: #0F172A; font-size: 15.5px;">${escapeHtml(recipientName)}</strong>
          </div>
          <h1 style="margin: 3px 0 6px 0; font-size: 23px; font-weight: 900; color: #003366; line-height: 1.15;">
            Consolidado Maestro de Cartera y Edades<br>
            <span style="color: #16A34A;">Provexpress S.A.S.</span>
          </h1>
          <p style="margin: 0; font-size: 12px; color: #475569; line-height: 1.35;">
            Visión ejecutiva al corte del <strong>${formattedCutoff}</strong> por dirección comercial, edades de vencimiento y principales cuentas por cobrar.
          </p>
        </td>
        <td width="175" valign="bottom" align="center" style="padding-right: 10px;">
          <img src="${avatarSrc}" width="165" style="display: block; border: 0; width: 165px; height: auto; margin: 0 auto;" alt="Gerencia" />
        </td>
        <td width="130" valign="middle" align="right">
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFFFF; border: 1.5px solid #E2E8F0; border-radius: 14px; padding: 14px 10px; width: 124px; text-align: center;">
            <tr>
              <td align="center">
                <div style="background-color: #003366; color: #FFFFFF; width: 28px; height: 28px; border-radius: 50%; font-size: 14px; line-height: 28px; margin: 0 auto 8px auto;">🏛</div>
                <div style="font-size: 11px; font-weight: 800; color: #003366; line-height: 1.3;">Informe<br>Gerencial</div>
                <div style="margin-top: 6px; padding-top: 6px; border-top: 1px dashed #E2E8F0; font-size: 9.5px; font-weight: 700; color: #15803D;">100% COMPAÑÍA</div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    ${renderCustomNoteBanner(customNote)}

    <!-- 2. 4 TARJETAS KPI COMPAÑÍA -->
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-bottom: 18px;">
      <tr>
        <td width="27%" valign="top" class="kpi-cell" style="padding-right: 8px;">
          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #F8FAFC; border: 1.5px solid #CBD5E1; border-radius: 12px; padding: 12px;">
            <tr><td style="font-size: 10.5px; font-weight: 700; color: #475569; text-transform: uppercase;">Saldo Total Compañía</td></tr>
            <tr><td style="font-size: 17px; font-weight: 900; color: #003366; padding-top: 6px;">${formatCurrency(carteraData.totalSaldo)}</td></tr>
          </table>
        </td>
        <td width="26%" valign="top" class="kpi-cell" style="padding-right: 8px;">
          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #F0FDF4; border: 1.5px solid #BBF7D0; border-radius: 12px; padding: 12px;">
            <tr><td style="font-size: 10.5px; font-weight: 700; color: #166534; text-transform: uppercase;">Cartera al Día</td></tr>
            <tr><td style="font-size: 17px; font-weight: 900; color: #15803D; padding-top: 6px;">${formatCurrency(carteraData.totalCorriente)}</td></tr>
          </table>
        </td>
        <td width="26%" valign="top" class="kpi-cell" style="padding-right: 8px;">
          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FEF2F2; border: 1.5px solid #FECACA; border-radius: 12px; padding: 12px;">
            <tr><td style="font-size: 10.5px; font-weight: 700; color: #991B1B; text-transform: uppercase;">En Mora (${formatPercent(carteraData.porcentajeVencido)})</td></tr>
            <tr><td style="font-size: 17px; font-weight: 900; color: #B91C1C; padding-top: 6px;">${formatCurrency(carteraData.totalVencido)}</td></tr>
          </table>
        </td>
        <td width="21%" valign="top" class="kpi-cell">
          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #FFFFFF; border: 1.5px solid #E2E8F0; border-radius: 12px; padding: 12px;">
            <tr><td style="font-size: 10.5px; font-weight: 700; color: #475569; text-transform: uppercase;">Volumen Activo</td></tr>
            <tr><td style="font-size: 15.5px; font-weight: 900; color: #1E3A8A; padding-top: 6px;">${formatNumber(carteraData.totalDocumentos)} fact.</td></tr>
            <tr><td style="font-size: 10px; color: #64748B;">${formatNumber(carteraData.clientesUnicos)} clientes</td></tr>
          </table>
        </td>
      </tr>
    </table>

    <!-- 3. TABLA CONSOLIDADA POR DIRECCIÓN COMERCIAL -->
    <div style="font-size: 14px; font-weight: 850; color: #0F172A; margin-bottom: 8px;">
      👔 Resumen por Dirección Comercial (Grupos 1 a 4 &amp; Especiales)
    </div>
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="border: 1px solid #CBD5E1; border-radius: 10px; overflow: hidden; border-collapse: separate; border-spacing: 0; margin-bottom: 18px;">
      <thead>
        <tr bgcolor="#003366" style="background-color: #003366; color: #FFFFFF;">
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 12px; text-align: left; font-size: 11px; font-weight: 700;">Dirección &amp; Grupo</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 8px; text-align: center; font-size: 11px; font-weight: 700;">Facturas</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 10px; text-align: right; font-size: 11px; font-weight: 700;">Al Día</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 10px; text-align: right; font-size: 11px; font-weight: 700;">En Mora</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 8px; text-align: center; font-size: 11px; font-weight: 700;">% Mora</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 12px; text-align: right; font-size: 11px; font-weight: 700;">Saldo Total</th>
        </tr>
      </thead>
      <tbody>${groupsRowsHtml}</tbody>
    </table>

    <!-- 4. DISTRIBUCIÓN POR EDADES -->
    <div style="font-size: 14px; font-weight: 850; color: #0F172A; margin-bottom: 8px;">
      📊 Distribución Global por Edades de Vencimiento
    </div>
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="border: 1px solid #CBD5E1; border-radius: 10px; overflow: hidden; border-collapse: separate; border-spacing: 0; margin-bottom: 18px;">
      <thead>
        <tr bgcolor="#003366" style="background-color: #003366; color: #FFFFFF;">
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 12px; text-align: left; font-size: 11px; font-weight: 700;">Rango de Edad</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 10px; text-align: center; font-size: 11px; font-weight: 700;">Facturas</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 12px; text-align: right; font-size: 11px; font-weight: 700;">Saldo ($ COP)</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 12px; text-align: right; font-size: 11px; font-weight: 700;">% Total</th>
        </tr>
      </thead>
      <tbody>${agingRowsHtml}</tbody>
    </table>

    <!-- 5. TOP 5 CLIENTES -->
    <div style="font-size: 14px; font-weight: 850; color: #0F172A; margin-bottom: 8px;">
      🏢 Top 5 Clientes de Mayor Saldo Pendiente
    </div>
    <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="border: 1px solid #CBD5E1; border-radius: 10px; overflow: hidden; border-collapse: separate; border-spacing: 0;">
      <thead>
        <tr bgcolor="#003366" style="background-color: #003366; color: #FFFFFF;">
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 12px; text-align: left; font-size: 11px; font-weight: 700;">Cliente / Asesor</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 10px; text-align: center; font-size: 11px; font-weight: 700;">Fact.</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 12px; text-align: right; font-size: 11px; font-weight: 700;">Saldo Vencido</th>
          <th bgcolor="#003366" style="background-color: #003366; color: #FFFFFF; padding: 9px 12px; text-align: right; font-size: 11px; font-weight: 700;">Saldo Total</th>
        </tr>
      </thead>
      <tbody>${top5CustomersHtml}</tbody>
    </table>

    ${renderExcelAttachmentBanner(
      `Consolidado_Gerencia_Cartera_${carteraData.fechaCorte}.xlsx`,
      `Se adjunta el libro Excel maestro con el detalle de las <strong>${formatNumber(carteraData.totalDocumentos)}</strong> facturas, edades, recibos de caja y notas crédito.`
    )}

    ${renderInternalFooter()}
  `;

  const prefix = testBadgeLabel ? `[${testBadgeLabel}] ` : '';
  const subject = `${prefix}Consolidado Maestro de Cartera · Gerencia Provexpress · Corte ${carteraData.fechaCorte}`;
  return { subject, html: wrapEmailShell(subject, inner) };
}

export function buildCarteraEmailHtml(options: EmailTemplateOptions): { subject: string; html: string } {
  switch (options.role) {
    case 'client':
      return buildClientEmail(options);
    case 'executive':
      return buildExecutiveEmail(options);
    case 'director':
      return buildDirectorEmail(options);
    case 'gerencia':
    default:
      return buildGerenciaEmail(options);
  }
}
