import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common'
import { LookupService } from '../lookup/lookup.service'
import { dasCycle, saoPauloDate, yearsFor, type DasCycle } from './das-calendar'

export type CurrentDas = DasCycle & {
  /** `false` quando a BrasilAPI não respondeu e só o fim de semana foi considerado. */
  feriadosConsiderados: boolean
}

/** DAS-MEI em aberto hoje, com os feriados nacionais da BrasilAPI. */
@Injectable()
export class DasService {
  private readonly logger = new Logger(DasService.name)

  constructor(private readonly lookup: LookupService) {}

  async current(now: Date = new Date()): Promise<CurrentDas> {
    const today = saoPauloDate(now)
    try {
      const holidays = new Set<string>()
      for (const ano of yearsFor(today)) {
        const { feriados } = await this.lookup.feriados(ano)
        for (const f of feriados) holidays.add(f.data)
      }
      return { ...dasCycle(today, holidays), feriadosConsiderados: true }
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException)) throw error
      this.logger.warn('Holidays unavailable; DAS due date uses weekends only')
      return { ...dasCycle(today, new Set()), feriadosConsiderados: false }
    }
  }
}
