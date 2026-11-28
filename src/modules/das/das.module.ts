import { Module } from '@nestjs/common'
import { LookupModule } from '../lookup/lookup.module'
import { DasService } from './das.service'

@Module({
  imports: [LookupModule],
  providers: [DasService],
  exports: [DasService],
})
export class DasModule {}
