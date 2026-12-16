import type { Tone } from './billing';

export interface CreditPack { id: number; name: string; requests: number; price: number; currency: string; active: boolean }
export interface CreditRequest {
  id: number; companyId: string; companyName?: string; packName: string; requests: number; amount: number; currency: string;
  reference: string | null; hasReceipt?: boolean; receiptUrl?: string | null; payerPhone: string | null; note: string | null; status: 'pending' | 'approved' | 'rejected';
  reviewNote: string | null; createdAt: string | null; reviewedAt: string | null;
}
export interface CreditMove { delta: number; reason: 'free' | 'purchase' | 'grant' | 'refund'; note: string | null; at: string | null }
export interface CreditSummary { balance: number; free: number; usedThisMonth: number; packs: CreditPack[]; requests: CreditRequest[]; history: CreditMove[] }
export interface CompanyCredit { id: string; name: string; balance: number; started: boolean; usedThisMonth: number }

export const CREDIT_REQUEST_STATUS: Record<CreditRequest['status'], { label: string; tone: Tone }> = {
  pending: { label: 'قيد المراجعة', tone: 'warning' },
  approved: { label: 'تم الشحن', tone: 'good' },
  rejected: { label: 'مرفوض', tone: 'critical' },
};

export const MOVE_LABEL: Record<string, string> = { free: 'طلبات مجانية', purchase: 'شحن رصيد', grant: 'إضافة من الإدارة', refund: 'استرجاع طلب لم يُرد عليه' };

export const requestsWord = (n: number) => (n === 1 ? 'طلب واحد' : n === 2 ? 'طلبان' : n >= 3 && n <= 10 ? `${n} طلبات` : `${n} طلب`);
