import { BadGatewayException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { configuredSecret } from '../../../common/config/secrets';

export interface PaymobItem {
  name: string;
  amount: number;
  description?: string;
  quantity: number;
}

export interface PaymobIntentionInput {
  amountCents: number;
  currency: string;
  items: PaymobItem[];
  billingData: Record<string, string>;
  specialReference: string;
  notificationUrl: string;
  redirectionUrl: string;
}

export interface PaymobIntention {
  /** Paymob intention id (stored as the provider invoice id). */
  id: string;
  /** Paymob order id; the transaction callback carries it as `obj.order.id`. */
  intentionOrderId: string;
  clientSecret: string;
}

type HttpResponse = { ok: boolean; status: number; text(): Promise<string> };
type HttpFetch = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<HttpResponse>;

const TIMEOUT_MS = 15_000;

/**
 * Paymob Accept, Intention API (the current card/wallet flow): one server call creates the intention,
 * then the browser is redirected to Paymob's Unified Checkout with its client secret. Paymob sends the
 * signed transaction callback to our webhook, which is the only authority on whether access is granted.
 */
@Injectable()
export class PaymobGateway {
  private readonly logger = new Logger(PaymobGateway.name);

  constructor(private readonly config: ConfigService) {}

  private secretKey(): string | undefined {
    return configuredSecret(this.config.get<string>('PAYMOB_SECRET_KEY'));
  }

  private publicKey(): string | undefined {
    const value = (this.config.get<string>('PAYMOB_PUBLIC_KEY') ?? '').trim();
    if (value.length < 8 || /\.\.\.$/.test(value) || /your[-_ ]|placeholder|example/i.test(value)) return undefined;
    return value;
  }

  private integrationIds(): Array<number | string> {
    const raw = (this.config.get<string>('PAYMOB_INTEGRATION_ID') ?? '').trim();
    if (!raw) return [];
    return raw
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean)
      .map((v) => (/^\d+$/.test(v) ? Number(v) : v));
  }

  baseUrl(): string {
    return (this.config.get<string>('PAYMOB_BASE_URL') || 'https://accept.paymob.com').replace(/\/+$/, '');
  }

  /**
   * Paymob must be able to POST the signed callback. API_BASE_URL is preferred; PUBLIC_BASE_URL works too
   * because the web app proxies /api/* to this backend. An explicit URL wins for tunnels and staging.
   */
  notificationUrl(): string | undefined {
    const explicit = (this.config.get<string>('PAYMOB_NOTIFICATION_URL') ?? '').trim();
    if (explicit) return explicit;
    const origin = (
      this.config.get<string>('API_BASE_URL') ||
      this.config.get<string>('PUBLIC_BASE_URL') ||
      this.config.get<string>('FRONTEND_URL') ||
      ''
    ).replace(/\/+$/, '');
    return origin ? `${origin}/api/webhooks/paymob` : undefined;
  }

  /** A half-configured Paymob is reported as unavailable rather than letting a customer pay into a void. */
  isEnabled(): boolean {
    return !!(this.secretKey() && this.publicKey() && this.integrationIds().length && this.notificationUrl() && configuredSecret(this.config.get<string>('PAYMOB_HMAC_SECRET')));
  }

  async createIntention(input: PaymobIntentionInput): Promise<PaymobIntention> {
    const secret = this.secretKey();
    const publicKey = this.publicKey();
    const notificationUrl = input.notificationUrl || this.notificationUrl();
    if (!secret || !publicKey || !this.integrationIds().length || !notificationUrl) {
      throw new ServiceUnavailableException({ message: 'إعداد Paymob غير مكتمل', code: 'PAYMENT_NOT_CONFIGURED' });
    }

    const body = {
      amount: input.amountCents,
      currency: input.currency.toUpperCase(),
      payment_methods: this.integrationIds(),
      items: input.items,
      billing_data: input.billingData,
      special_reference: input.specialReference,
      notification_url: notificationUrl,
      redirection_url: input.redirectionUrl,
      expiration: 3600,
    };

    const response = await this.post(`${this.baseUrl()}/v1/intention/`, {
      Authorization: `Token ${secret}`,
      'Content-Type': 'application/json',
    }, body);

    if (!response.ok || !response.body?.client_secret || response.body?.intention_order_id == null) {
      this.logger.error(`Paymob intention failed (${response.status}): ${response.text?.slice(0, 500)}`);
      throw new BadGatewayException({
        message: 'تعذّر بدء الدفع عبر Paymob. حاول مرة أخرى أو اختر طريقة دفع أخرى.',
        code: 'PAYMENT_PROVIDER_ERROR',
      });
    }

    return {
      id: String(response.body.id ?? ''),
      intentionOrderId: String(response.body.intention_order_id),
      clientSecret: String(response.body.client_secret),
    };
  }

  checkoutUrl(clientSecret: string): string {
    const publicKey = this.publicKey();
    if (!publicKey) throw new ServiceUnavailableException({ message: 'إعداد Paymob غير مكتمل', code: 'PAYMENT_NOT_CONFIGURED' });
    return `${this.baseUrl()}/unifiedcheckout/?publicKey=${encodeURIComponent(publicKey)}&clientSecret=${encodeURIComponent(clientSecret)}`;
  }

  private async post(url: string, headers: Record<string, string>, body: unknown): Promise<{ ok: boolean; status: number; body: any; text: string }> {
    const fetchFn = (globalThis as unknown as { fetch?: HttpFetch }).fetch;
    if (!fetchFn) throw new BadGatewayException({ message: 'تعذر الاتصال ببوابة الدفع', code: 'PAYMENT_PROVIDER_ERROR' });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetchFn(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await res.text();
      let parsed: any = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      return { ok: res.ok, status: res.status, body: parsed, text };
    } catch (error: any) {
      this.logger.error(`Paymob request failed: ${error?.message ?? error}`);
      throw new BadGatewayException({
        message: 'تعذّر الاتصال ببوابة الدفع. حاول مرة أخرى بعد قليل.',
        code: 'PAYMENT_PROVIDER_ERROR',
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
