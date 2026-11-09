import { Body, Controller, ForbiddenException, Post } from '@nestjs/common';
import { CheckoutService } from './checkout.service';
import { StartCheckoutDto } from './dto/start-checkout.dto';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { Entitlement } from '../../common/decorators/entitlement.decorator';
import { tenantScope, TenantPrincipal } from '../../common/tenant/tenant-scope';

@Controller('billing/checkout')
@TenantApi()
@Entitlement('billing') // a lapsed company can still start a payment
export class CheckoutController {
  constructor(private readonly checkout: CheckoutService) {}

  @Post()
  @RequirePermission('billing.manage')
  start(@Body() dto: StartCheckoutDto, @Tenant() user: TenantPrincipal) {
    const companyId = tenantScope(user);
    if (!companyId) throw new ForbiddenException({ message: 'الدفع متاح لشركة فقط', code: 'NO_COMPANY' });
    return this.checkout.start(companyId, user, dto);
  }
}
