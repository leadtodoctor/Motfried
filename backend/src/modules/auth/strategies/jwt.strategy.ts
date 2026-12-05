import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { InjectRepository } from '@nestjs/typeorm';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { Repository } from 'typeorm';
import { resolveJwtSecret } from '../../../common/config/jwt-secret';
import { PLATFORM_ADMIN, TenantPrincipal } from '../../../common/tenant/tenant-scope';
import { Company } from '../../companies/entities/company.entity';
import { OWNER_KEY } from '../../rbac/permissions.catalogue';
import { User, UserStatus } from '../../users/entities/user.entity';
import { RbacService } from '../../rbac/rbac.service';
import { CompanyMembership, MembershipStatus } from '../../company-memberships/entities/company-membership.entity';
import { viewedCompany } from './view-company';


@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(CompanyMembership) private readonly memberships: Repository<CompanyMembership>,
    private readonly rbac: RbacService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        // Cookie first (web)
        (req: Request) => {
          return req?.cookies?.access_token || null;
        },
        // Then Authorization header (mobile)
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      secretOrKey: resolveJwtSecret(config.get<string>('JWT_SECRET')),
      passReqToCallback: true,
    });
  }

  /**
   * The token only proves identity (`sub`). Company, platform role and membership role
   * are re-read from the database on every request, so suspending a user or changing
   * their role takes effect immediately and nothing authorisation-related is taken
   * from the token or the client.
   */
  /**
   * «آخر ظهور»: stamp the membership with this request's time and channel (a cookie is the website, a bearer token the app),
   * at most once a minute per member unless the channel changed. Fire and forget: a failed stamp never fails the request,
   * and updated_at is kept as it was so the stamp does not read as an edit of the account.
   */
  private touch(m: CompanyMembership, req: Request) {
    const via: 'app' | 'web' = req?.cookies?.access_token ? 'web' : 'app';
    const now = new Date();
    if (m.last_seen_at && now.getTime() - new Date(m.last_seen_at).getTime() < 60_000 && m.last_seen_via === via) return;
    void Promise.resolve()
      .then(() => this.memberships.query('UPDATE company_memberships SET last_seen_at = ?, last_seen_via = ?, updated_at = updated_at WHERE id = ?', [now, via, m.id]))
      .catch(() => undefined);
  }

  async validate(req: Request, payload: any): Promise<TenantPrincipal> {
    if (!payload?.sub) {
      throw new UnauthorizedException('Invalid token payload');
    }
    const user = await this.users.findOne({ where: { id: payload.sub } });
    if (!user || user.status === UserStatus.SUSPENDED || user.status === UserStatus.INACTIVE) {
      throw new UnauthorizedException('Account is not active');
    }

    // Logout and password changes bump the user's token_version, which kills every older token.
    if ((payload.tv ?? 0) !== (user.token_version ?? 0)) {
      throw new UnauthorizedException('Session is no longer valid');
    }

    // Company view (/platform/view/<company>/... on the web): a request naming a company is honoured for a platform
    // admin alone, and only to read (JwtAuthGuard refuses every write). The company, the owner's role and permissions
    // are resolved here from the database; nothing but the company id comes from the request. Everyone else is
    // resolved as usual below, whatever the request names.
    const viewAs = user.platform_role === PLATFORM_ADMIN ? viewedCompany(req) : null;
    if (viewAs) {
      const company = await this.users.manager.getRepository(Company).findOne({ where: { id: viewAs }, select: { id: true } });
      if (company) {
        return {
          id: user.id,
          email: user.email,
          name: user.name,
          company_id: company.id,
          role: OWNER_KEY,
          permissions: await this.rbac.permissionsFor(company.id, OWNER_KEY),
          platform_role: null,
          team_id: null,
          must_change_password: !!user.must_change_password,
          view_as: true,
        };
      }
    }

    let role: string | undefined;
    let membership: CompanyMembership | null = null;
    if (user.company_id) {
      membership = await this.memberships.findOne({
        where: { user_id: user.id, company_id: user.company_id, status: MembershipStatus.ACTIVE },
      });
      role = membership?.role;
      if (membership) this.touch(membership, req);
    }

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      // No active membership => no company access (suspended/removed members lose tenant data at once).
      company_id: role ? user.company_id : null,
      role: role ?? null,
      // Resolved from the database like the role itself: never taken from the token or the client.
      permissions: role ? await this.rbac.permissionsFor(user.company_id, role) : [],
      platform_role: user.platform_role === PLATFORM_ADMIN ? PLATFORM_ADMIN : null,
      team_id: null,
      must_change_password: !!user.must_change_password,
    };
  }
}
