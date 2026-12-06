import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PublicFormService } from './public-form.service';

const LIMIT = Number(process.env.PUBLIC_LEAD_LIMIT) > 0 ? Number(process.env.PUBLIC_LEAD_LIMIT) : 2;

/** The doctor's public registration page API. No login: the slug is the only key, and nothing stored is ever revealed. */
@Controller('dr/:slug')
export class PublicFormController {
  constructor(private readonly service: PublicFormService) {}

  @Get('info')
  info(@Param('slug') slug: string) {
    return this.service.info(slug);
  }

  @Post('lead')
  @HttpCode(201)
  @Throttle({ default: { limit: LIMIT, ttl: 60000 } })
  async lead(@Param('slug') slug: string, @Body() body: any) {
    const res = await this.service.submit(slug, body);
    if (res.fields) throw new BadRequestException({ message: 'راجع البيانات', error: 'راجع البيانات', fields: res.fields });
    return { ok: true };
  }
}

/** A campaign's public registration page API (/f/:slug): every lead it takes lands in that campaign. */
@Controller('f/:slug')
export class CampaignFormController {
  constructor(private readonly service: PublicFormService) {}

  @Get('info')
  info(@Param('slug') slug: string) {
    return this.service.formInfo(slug);
  }

  @Post('lead')
  @HttpCode(201)
  @Throttle({ default: { limit: LIMIT, ttl: 60000 } })
  async lead(@Param('slug') slug: string, @Body() body: any) {
    const res = await this.service.formSubmit(slug, body);
    if (res.fields) throw new BadRequestException({ message: 'راجع البيانات', error: 'راجع البيانات', fields: res.fields });
    return { ok: true };
  }
}
