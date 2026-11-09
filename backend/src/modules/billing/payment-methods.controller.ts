import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Entitlement } from '../../common/decorators/entitlement.decorator';
import { RequirePermissionOrPlatform } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { StripeGateway } from './providers/stripe.gateway';
import { PaymobGateway } from './providers/paymob.gateway';

const clean = (v: string | undefined) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Only a real http(s) link is ever offered as a button; anything else (a handle, javascript:) is text at most. */
const webLink = (v: string | null): string | null => {
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
};

/**
 * Where a company sends a manual payment and which hosted card pages are ready. Read-only: the actual charge
 * is always started server-side from a plan price row, never from anything this response contains.
 */
@Controller('billing/payment-methods')
@TenantApi()
@Entitlement('billing') // a lapsed company must still be able to see how to pay
export class PaymentMethodsController {
  constructor(
    private readonly config: ConfigService,
    private readonly stripe: StripeGateway,
    private readonly paymob: PaymobGateway,
  ) {}

  @Get()
  @RequirePermissionOrPlatform('billing.view')
  get() {
    // INSTAPAY_LINK: the payment link the "transfer" button opens. INSTAPAY_ADDRESS: the handle to copy (it may also
    // be a link, which then doubles as the button). Either one is enough to offer InstaPay.
    const address = clean(this.config.get<string>('INSTAPAY_ADDRESS'));
    const link = webLink(clean(this.config.get<string>('INSTAPAY_LINK'))) ?? webLink(address);
    return {
      instapay:
        address || link
          ? { address: address ?? null, url: link, account_name: clean(this.config.get<string>('INSTAPAY_ACCOUNT_NAME')) }
          : null,
      stripe: this.stripe.isEnabled() ? { enabled: true } : null,
      paymob: this.paymob.isEnabled() ? { enabled: true } : null,
      support_whatsapp: clean(this.config.get<string>('BILLING_SUPPORT_WHATSAPP')),
    };
  }
}
