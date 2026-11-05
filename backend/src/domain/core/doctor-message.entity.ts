import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { Company } from '../../modules/companies/entities/company.entity';
import { CompanyRef, IdPk, IdRef, UtcNow } from '../columns';
import { Doctor } from './doctor.entity';

/** A ready-made message a rep can send for one doctor's leads; the server fills it with the lead's own data. */
@Entity('doctor_messages')
@Index('IDX_doctor_messages_doctor_sort', ['company_id', 'doctor_id', 'sort_order'])
export class DoctorMessage {
  @IdPk()
  id: number;

  @CompanyRef()
  company_id: string;

  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id', foreignKeyConstraintName: 'FK_doctor_messages_company' })
  company: Company;

  @IdRef('doctor_id')
  doctor_id: number;

  @ManyToOne(() => Doctor, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'company_id', referencedColumnName: 'company_id', foreignKeyConstraintName: 'FK_doctor_messages_doctor' },
    { name: 'doctor_id', referencedColumnName: 'id' },
  ])
  doctor: Doctor;

  @Column({ length: 255 })
  title: string;

  @Column({ type: 'text' })
  body: string;

  @Column({ type: 'int', default: 0 })
  sort_order: number;

  @UtcNow('created_at')
  created_at: Date;
}
