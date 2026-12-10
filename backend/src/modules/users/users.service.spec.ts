/**
 * Unit Tests - Users Service
 * Tests: CRUD operations for users
 */

import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UsersService } from './users.service';
import { User, UserStatus } from './entities/user.entity';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { CompanyMembership } from '../company-memberships/entities/company-membership.entity';
import { RbacService } from '../rbac/rbac.service';
import { PlanLimitsService, PlanLimitReached } from '../subscriptions/plan-limits.service';
import { BadRequestException, NotFoundException, ConflictException } from '@nestjs/common';

// argon2 is a native module; hashing is not what these tests check.
jest.mock('argon2', () => ({ hash: jest.fn(async (p: string) => `hashed:${p}`), verify: jest.fn(async () => true) }));

describe('UsersService', () => {
  let service: UsersService;
  let repo: Repository<User>;

  const mockUser: User = {
    id: 'test-user-id',
    name: 'Test User',
    email: 'test@example.com',
    password_hash: 'hashed-password',
    phone: '+1234567890',
    address: 'Test Address',
    social_links: null,
    company_id: 'test-company-id',
    platform_role: 'owner',
    status: UserStatus.ACTIVE,
    whatsapp_phone: null,
    memberships: [],
    created_at: new Date(),
    updated_at: new Date(),
  };

  const mockRepo = {
    create: jest.fn(),
    save: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    // remove() asks the database whether the user is a company's CRM Admin (company-owner.ts); nobody is, by default
    manager: { query: jest.fn().mockResolvedValue([]) },
  };

  const mockMemberships = { create: jest.fn((v) => v), save: jest.fn(), find: jest.fn().mockResolvedValue([]) };
  const mockLimits = { assertRoom: jest.fn().mockResolvedValue(undefined) };
  const admin = { id: 'admin-id', platform_role: 'platform_admin' };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getRepositoryToken(User), useValue: mockRepo },
        { provide: getRepositoryToken(CompanyMembership), useValue: mockMemberships },
        { provide: RbacService, useValue: { assertCanAssign: jest.fn().mockResolvedValue(undefined), assertMediaBuyerFree: jest.fn().mockResolvedValue(undefined) } },
        { provide: PlanLimitsService, useValue: mockLimits },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
    repo = module.get(getRepositoryToken(User));

    jest.clearAllMocks();
  });

  describe('create', () => {
    const createDto: CreateUserDto = {
      name: 'New User',
      email: 'new@example.com',
      password: 'password123',
      company_id: 'test-company-id',
      role: 'owner',
    };

    it('should create a user successfully', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      mockRepo.create.mockReturnValue(mockUser);
      mockRepo.save.mockResolvedValue(mockUser);

      const result = await service.create(createDto);

      expect(mockRepo.findOne).toHaveBeenCalledWith({ where: { email: 'new@example.com' } });
      expect(mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'New User',
          email: 'new@example.com',
          status: UserStatus.ACTIVE,
        }),
      );
      expect(result).toEqual(mockUser);
    });

    it('should throw ConflictException if email exists', async () => {
      mockRepo.findOne.mockResolvedValue(mockUser);

      await expect(service.create(createDto)).rejects.toThrow(ConflictException);
    });

    it("checks the plan's seat limit before adding a live account, and saves nothing when it is full", async () => {
      mockRepo.findOne.mockResolvedValue(null);
      mockLimits.assertRoom.mockRejectedValueOnce(new PlanLimitReached('users', 3, 3));

      await expect(service.create(createDto)).rejects.toThrow(/الأقصى/);
      expect(mockLimits.assertRoom).toHaveBeenCalledWith('test-company-id', 'users', undefined);
      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it('does not count an account created stopped', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      mockRepo.create.mockReturnValue(mockUser);
      mockRepo.save.mockResolvedValue(mockUser);

      await service.create({ ...createDto, status: UserStatus.INACTIVE } as CreateUserDto);
      expect(mockLimits.assertRoom).not.toHaveBeenCalled();
    });
  });

  describe('changeStatus', () => {
    const actor = { id: 'ceo-id', company_id: 'test-company-id', permissions: ['accounts.admin'] } as any;

    it('turning a stopped employee back on needs a free seat', async () => {
      mockRepo.findOne.mockResolvedValue({ ...mockUser, platform_role: null, status: UserStatus.INACTIVE, phone_key: null });
      mockMemberships.find.mockResolvedValueOnce([{ company_id: 'test-company-id' }]);
      mockLimits.assertRoom.mockRejectedValueOnce(new PlanLimitReached('users', 2, 2));

      await expect(service.changeStatus('test-user-id', UserStatus.ACTIVE, actor)).rejects.toThrow(/الأقصى/);
      expect(mockRepo.update).not.toHaveBeenCalled();
    });

    it('stopping an employee needs no seat check', async () => {
      mockRepo.findOne.mockResolvedValue({ ...mockUser, platform_role: null, status: UserStatus.ACTIVE, phone_key: null });

      mockRepo.update.mockResolvedValueOnce({ affected: 1 });
      await service.changeStatus('test-user-id', UserStatus.INACTIVE, actor);
      expect(mockLimits.assertRoom).not.toHaveBeenCalled();
      expect(mockRepo.update).toHaveBeenCalledWith('test-user-id', { status: UserStatus.INACTIVE });
    });
  });

  describe('findAll', () => {
    it('should return all users', async () => {
      mockRepo.find.mockResolvedValue([mockUser]);

      const result = await service.findAll();

      expect(mockRepo.find).toHaveBeenCalled();
      expect(result).toEqual([mockUser]);
    });
  });

  describe('findOne', () => {
    it('should return a user by id', async () => {
      mockRepo.findOne.mockResolvedValue(mockUser);

      const result = await service.findOne('test-user-id');

      expect(mockRepo.findOne).toHaveBeenCalledWith({ where: { id: 'test-user-id' } });
      expect(result).toEqual(mockUser);
    });

    it('should throw NotFoundException if user not found', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.findOne('non-existent')).rejects.toThrow(NotFoundException);
    });
  });

  describe('update', () => {
    const updateDto: UpdateUserDto = {
      name: 'Updated User',
    };

    it('should update a user successfully', async () => {
      mockRepo.findOne.mockResolvedValue(mockUser);
      mockRepo.update.mockResolvedValue({ affected: 1, raw: [] });
      mockRepo.findOne.mockResolvedValue({ ...mockUser, name: 'Updated User' });

      const result = await service.update('test-user-id', updateDto, admin);

      expect(mockRepo.findOne).toHaveBeenCalledWith({ where: { id: 'test-user-id' } });
      expect(mockRepo.update).toHaveBeenCalledWith('test-user-id', updateDto);
      expect(result.name).toBe('Updated User');
    });

    it('should throw NotFoundException if user not found', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.update('non-existent', updateDto, admin)).rejects.toThrow(NotFoundException);
    });

    const crmAdmin = { id: 'owner-id', company_id: 'test-company-id', role: 'owner', permissions: ['accounts.manage'] } as any;

    it("a company's CRM Admin changes a member's email and password, not only the name", async () => {
      mockMemberships.findOne = jest.fn().mockResolvedValue({ role: 'sales' });
      mockRepo.findOne.mockReset();
      mockRepo.findOne
        .mockResolvedValueOnce(mockUser) // the member, inside the company
        .mockResolvedValueOnce(null) // nobody else has the new email
        .mockResolvedValueOnce({ ...mockUser, email: 'new@example.com' });
      mockRepo.update.mockResolvedValue({ affected: 1, raw: [] });
      await service.update('test-user-id', { name: 'N', email: ' new@example.com ', password: 'newpass123', current_password: 'oldpass123' } as any, crmAdmin);
      const [, updates] = mockRepo.update.mock.calls.at(-1);
      expect(updates).toMatchObject({ name: 'N', email: 'new@example.com' });
      expect(typeof updates.password_hash).toBe('string');
      expect(updates.password).toBeUndefined();
    });

    it("asks the CRM Admin for the member's current password before setting a new one", async () => {
      mockMemberships.findOne = jest.fn().mockResolvedValue({ role: 'sales' });
      mockRepo.findOne.mockReset();
      mockRepo.findOne.mockResolvedValue(mockUser);
      await expect(service.update('test-user-id', { password: 'newpass123' }, crmAdmin)).rejects.toThrow(BadRequestException);
      const argon2 = jest.requireMock('argon2');
      argon2.verify.mockResolvedValueOnce(false);
      await expect(service.update('test-user-id', { password: 'newpass123', current_password: 'wrong' } as any, crmAdmin)).rejects.toThrow(BadRequestException);
    });

    it("refuses an email another account already uses", async () => {
      mockMemberships.findOne = jest.fn().mockResolvedValue({ role: 'sales' });
      mockRepo.findOne.mockReset();
      mockRepo.findOne.mockResolvedValueOnce(mockUser).mockResolvedValueOnce({ ...mockUser, id: 'someone-else' });
      await expect(service.update('test-user-id', { email: 'taken@example.com' }, crmAdmin)).rejects.toThrow(ConflictException);
    });

    it('a member still cannot change their own email or password through the profile update', async () => {
      mockRepo.findOne.mockReset();
      mockRepo.findOne.mockResolvedValue(mockUser);
      const self = { id: 'test-user-id', company_id: 'test-company-id', role: 'sales', permissions: [] } as any;
      await expect(service.update('test-user-id', { password: 'newpass123' }, self)).rejects.toThrow();
      await expect(service.update('test-user-id', { email: 'x@example.com' }, self)).rejects.toThrow();
    });
  });

  describe('remove', () => {
    it('should delete a user successfully', async () => {
      mockRepo.findOne.mockResolvedValue(mockUser);
      mockRepo.delete.mockResolvedValue({ affected: 1, raw: [] });

      const result = await service.remove('test-user-id');

      expect(mockRepo.findOne).toHaveBeenCalledWith({ where: { id: 'test-user-id' } });
      expect(mockRepo.delete).toHaveBeenCalledWith('test-user-id');
      expect(result.message).toBe('User deleted');
    });

    it('refuses a company\'s CRM Admin: they go only with the whole company', async () => {
      mockRepo.findOne.mockResolvedValue(mockUser);
      mockRepo.delete.mockClear();
      mockRepo.manager.query.mockResolvedValueOnce([{ 1: 1 }]);

      await expect(service.remove('test-user-id')).rejects.toThrow(/بحذف الشركة كلها/);
      expect(mockRepo.delete).not.toHaveBeenCalled();
    });
  });
});
