import { DataSource } from 'typeorm';
import { companyTerms } from '../../../common/terms/company-wording';
import { defaultTemplatesFor, MessageTemplateDef } from './templates';

/** The shipped templates in this company's words (its industry and its own overrides). */
export async function companyDefaultTemplates(ds: DataSource, companyId: string): Promise<MessageTemplateDef[]> {
  const t = (await companyTerms(ds, companyId)) as Record<string, string>;
  return defaultTemplatesFor({ case: t.case, client: t.client, campaign: t.campaign, service: t.service, booking: t.booking });
}

/** The template a company uses for a key: its own rewording, else the shipped one in its words. */
export async function companyTemplate(ds: DataSource, companyId: string, key: string): Promise<MessageTemplateDef | undefined> {
  const [own] = await ds.query('SELECT `key`, label, body FROM spec_message_templates WHERE company_id = ? AND `key` = ? LIMIT 1', [companyId, key]);
  if (own) return { key: own.key, label: own.label, body: own.body };
  return (await companyDefaultTemplates(ds, companyId)).find((t) => t.key === key);
}
