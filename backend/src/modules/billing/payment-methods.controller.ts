import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Entitlement } from '../../common/decorators/entitlement.decorator';
import { RequirePermissionOrPlatform } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';

const clean = (v: string | undefined) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * Where a company sends a manual payment, so the billing page can say it. Read from the environment
 * (INSTAPAY_ADDRESS, INSTAPAY_ACCOUNT_NAME, BILLING_SUPPORT_WHATSAPP); an unset address is reported as null and the
 * page asks the customer to contact support rather than showing a wrong one.
 */
@Controller('billing/payment-methods')
@TenantApi()
@Entitlement('billing') // a lapsed company must still be able to see how to pay
export class PaymentMethodsController {
  constructor(private readonly config: ConfigService) {}

  @Get()
  @RequirePermissionOrPlatform('billing.view')
  get() {
    const address = clean(this.config.get<string>('INSTAPAY_ADDRESS'));
    return {
      instapay: address ? { address, account_name: clean(this.config.get<string>('INSTAPAY_ACCOUNT_NAME')) } : null,
      support_whatsapp: clean(this.config.get<string>('BILLING_SUPPORT_WHATSAPP')),
    };
  }
}
