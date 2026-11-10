import { Module } from '@nestjs/common';
import { DoctorSheetsController } from './doctor-sheets.controller';
import { DoctorSheetsService } from './doctor-sheets.service';
import { SheetSource } from './sheet-source';
import { UploadPendingStore } from './upload-pending.store';
import { UploadsController } from './uploads.controller';
import { UploadsService } from './uploads.service';

@Module({
  controllers: [UploadsController, DoctorSheetsController],
  providers: [UploadsService, UploadPendingStore, SheetSource, DoctorSheetsService],
  exports: [UploadsService, DoctorSheetsService],
})
export class UploadsModule {}
