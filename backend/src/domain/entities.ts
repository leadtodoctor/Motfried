import { FINANCE_ENTITIES } from './finance/finance.entities';
import { PERFORMANCE_ENTITIES } from './performance/performance.entities';
import { ClinicPortal } from './clinic-portal/clinic-portal.entity';
import { Team } from './core/team.entity';
import { Doctor } from './core/doctor.entity';
import { Campaign } from './core/campaign.entity';
import { CampaignDoctor, CampaignMessage, CampaignPortal } from './core/campaign-extras.entity';
import { LeadStatusDef } from './core/lead-status.entity';
import { Service } from './core/service.entity';
import { Upload } from './core/upload.entity';
import { Lead } from './core/lead.entity';
import { LeadPhone } from './core/lead-phone.entity';
import { UserDoctor } from './core/user-doctor.entity';
import { DoctorSheet } from './core/doctor-sheet.entity';
import { DoctorMessage } from './core/doctor-message.entity';
import { Booking } from './history/booking.entity';
import { CallResult } from './history/call-result.entity';
import { CallLogEntry } from './history/call-log-entry.entity';
import { Reminder } from './history/reminder.entity';
import { BookingEvent } from './history/booking-event.entity';
import { LeadHandover } from './history/lead-handover.entity';
import { ClaimAttempt } from './history/claim-attempt.entity';
import { CallRecording } from './history/call-recording.entity';
import { RecordingFeedback } from './history/recording-feedback.entity';
import { RecordingAlert } from './history/recording-alert.entity';
import { Complaint } from './history/complaint.entity';

/**
 * The rebuilt tenant domain (docs/rebuild/06). Registered next to the port-era entities, which live on
 * under `spec_*` table names until the modules that use them are rebuilt.
 */
export const DOMAIN_ENTITIES = [
  Team, Doctor, Campaign, Service, Upload, Lead, LeadPhone, UserDoctor, DoctorMessage, DoctorSheet,
  Booking, CallResult, CallLogEntry, Reminder, BookingEvent, LeadHandover, ClaimAttempt, CallRecording, RecordingFeedback, RecordingAlert, Complaint,
  ClinicPortal, CampaignDoctor, CampaignMessage, CampaignPortal, LeadStatusDef,
  ...PERFORMANCE_ENTITIES,
  ...FINANCE_ENTITIES,
];
