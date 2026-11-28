import { describe, expect, it, mock } from 'bun:test'
import { ServiceUnavailableException } from '@nestjs/common'
import { DasService } from '@/modules/das/das.service'
import type { LookupService } from '@/modules/lookup/lookup.service'

const feriados = (ano: number) => ({
  ano,
  feriados:
    ano === 2026 ?
      [{ data: '2026-11-20', nome: 'Consciência negra', tipo: 'national' }]
    : [],
})

function build(feriadosMock: ReturnType<typeof mock>) {
  const lookup = { feriados: feriadosMock }
  return { das: new DasService(lookup as unknown as LookupService), lookup }
}

describe('DasService', () => {
  it('calcula o DAS em aberto com os feriados nacionais do ano', async () => {
    const { das } = build(mock(async (ano: number) => feriados(ano)))
    // 17/11/2026 12:00 em São Paulo
    expect(await das.current(new Date('2026-11-17T15:00:00Z'))).toEqual({
      competencia: '2026-10',
      vencimento: '2026-11-23',
      diasRestantes: 6,
      feriadosConsiderados: true,
    })
  })

  it('em dezembro busca também os feriados do ano seguinte', async () => {
    const feriadosMock = mock(async (ano: number) => feriados(ano))
    const { das } = build(feriadosMock)
    await das.current(new Date('2026-12-28T15:00:00Z'))
    expect(feriadosMock.mock.calls.map((c) => c[0])).toEqual([2026, 2027])
  })

  it('BrasilAPI fora do ar: calcula só com fim de semana e avisa que não considerou feriados', async () => {
    const { das } = build(
      mock(async () => {
        throw new ServiceUnavailableException()
      })
    )
    expect(await das.current(new Date('2026-11-17T15:00:00Z'))).toEqual({
      competencia: '2026-10',
      vencimento: '2026-11-20',
      diasRestantes: 3,
      feriadosConsiderados: false,
    })
  })

  it('erro inesperado não é engolido', async () => {
    const { das } = build(
      mock(async () => {
        throw new TypeError('bug')
      })
    )
    await expect(
      das.current(new Date('2026-11-17T15:00:00Z'))
    ).rejects.toBeInstanceOf(TypeError)
  })
})
