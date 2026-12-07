import type { CompetitorComparison, CompetitorRow } from '@mirhalgo/shared';
import type { CompanyActor } from '../middleware/requireMember.js';
import { getCompanyOffer } from './companyPortal.js';
import { rpc, totalOf } from './marketplace.js';

/*
 * MW_006 §5: competitor offers, Owners and Managers only (route permission). The SQL reads
 * return an anonymous label per order, the status, template, date and totals — never a company
 * id, name, alias or field values. Companies hiding their offers are only counted.
 */

/** GET /api/company/competitors */
export async function listCompetitors(actor: CompanyActor): Promise<CompetitorRow[]> {
  const rows = await rpc('company_competitors', { p_company: actor.companyId });
  return rows.map((row) => ({
    orderId: row.orderId,
    category: row.category,
    service: row.service,
    ours: row.ours.map((o) => ({
      id: o.id,
      status: o.status,
      total: totalOf(o.foreignMinor, o.foreignCurrency, o.egpMinor),
    })),
    visibleCount: row.visibleCount,
    hiddenCount: row.hiddenCount,
  }));
}

/** GET /api/company/competitors/:orderId (404 unless the company is matched with the order). */
export async function getComparison(
  actor: CompanyActor,
  reference: string,
): Promise<CompetitorComparison> {
  const raw = await rpc('company_competitor_offers', {
    p_company: actor.companyId,
    p_reference: reference,
  });
  return {
    orderId: raw.orderId,
    category: raw.category,
    ours: await Promise.all(raw.ourOfferIds.map((id) => getCompanyOffer(actor, id))),
    competitors: raw.competitors.map((c) => ({
      label: c.label,
      status: c.status,
      template: c.template,
      createdAt: c.createdAt,
      total: totalOf(c.foreignMinor, c.foreignCurrency, c.egpMinor),
    })),
    hiddenCount: raw.hiddenCount,
  };
}
