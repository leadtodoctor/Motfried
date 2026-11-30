import { ForbiddenException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';

/** The message every refusal gives: the CRM Admin goes only with the whole company. */
export const OWNER_DELETE_REFUSED = 'لا يمكن حذف الـ CRM Admin وحده؛ يُحذف فقط بحذف الشركة كلها، فيُحذف معه كل موظفيها وبياناتها وخدماتها';

/** Whether the user is the CRM Admin (owner) of any company: named as its owner, or holding the owner membership. */
export async function isCompanyOwner(db: DataSource | EntityManager, userId: string): Promise<boolean> {
  const rows: unknown[] = await db.query(
    `SELECT 1 FROM companies WHERE owner_user_id = ?
     UNION SELECT 1 FROM company_memberships WHERE user_id = ? AND role = 'owner' LIMIT 1`,
    [userId, userId],
  );
  return rows.length > 0;
}

/** Refuses to remove a CRM Admin on their own (users, memberships, the platform admin's delete). */
export async function assertNotCompanyOwner(db: DataSource | EntityManager, userId: string) {
  if (await isCompanyOwner(db, userId)) throw new ForbiddenException({ message: OWNER_DELETE_REFUSED, code: 'OWNER_NOT_DELETABLE' });
}
