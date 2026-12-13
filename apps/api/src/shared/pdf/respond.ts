import type { Context } from 'hono';
import type { AppEnv } from '../../config/env';
import type { ServiceScope } from '../context';
import { OrganizationRepository } from '../../modules/tenancy/infrastructure/organization-repository';
// Type-only: pdf-lib, fontkit and the embedded fonts (~1.8 MB of bundle) load on the first PDF, not at Worker startup.
import type { PdfMeta, PdfReport } from './pdf-report';

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const fmtDate = (d: string | null | undefined) => (d ? dateFmt.format(new Date(`${d.slice(0, 10)}T00:00:00Z`)) : '');
export const periodLabel = (from: string, to: string) => `${fmtDate(from)} – ${fmtDate(to)}`;

/** Start a report with the business's letterhead (name, legal name, tax id, address). */
export async function startReport(scope: ServiceScope, title: string, subtitle: string, opts: Pick<PdfMeta, 'landscape' | 'disclaimer'> = {}) {
  const org = await new OrganizationRepository(scope.db, scope.tenant.organizationId).organization();
  const { PdfReport } = await import('./pdf-report');
  return PdfReport.create({
    title,
    subtitle,
    businessName: org.name,
    businessLines: [org.legalName && org.legalName !== org.name ? org.legalName : null, org.taxId ? `Tax ID ${org.taxId}` : null, org.address],
    generatedAt: new Date(),
    timezone: scope.tenant.organization.timezone,
    ...opts,
  });
}

export async function respondPdf(c: Context<AppEnv>, filename: string, report: PdfReport) {
  const bytes = await report.bytes();
  c.header('Content-Type', 'application/pdf');
  c.header('Content-Disposition', `attachment; filename="${filename}.pdf"`);
  c.header('Cache-Control', 'private, no-store');
  return c.body(bytes as unknown as ArrayBuffer);
}
