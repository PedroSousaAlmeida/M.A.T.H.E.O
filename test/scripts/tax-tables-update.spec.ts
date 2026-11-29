import { describe, expect, it } from 'bun:test'
import type { TaxTables } from '@/modules/tax-codes/tax-tables'
import {
  diffTables,
  fetchWithTimeout,
  findLatestLink,
  runUpdate,
  versionKey,
} from '../../scripts/tax-tables-update'

const BASE = 'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica'
const ANEXO_B = `${BASE}/documentacao-atual/anexo-b-nbs2-lista-servico-nacional-snnfse-v1.01-20260122.xlsx`
const ANEXO_VIII = `${BASE}/rtc/anexo_viii-tabela-correlacao-v01-02-00-20261026.xlsx`

const page = (...links: string[]) =>
  `<html><body>${links.map((l) => `<a href="${l}">baixar</a>`).join('')}</body></html>`

const tables = (overrides: Partial<TaxTables> = {}): TaxTables => ({
  sources: [
    'anexo-b-nbs2-lista-servico-nacional-snnfse-v1.01-20260122.xlsx',
    'anexo_viii-tabela-correlacao-v01-02-00-20261026.xlsx',
  ],
  services: [
    { code: '010101', description: 'Análise de sistemas.', group: null },
    { code: '010201', description: 'Programação.', group: null },
  ],
  nbs: [{ code: '115021000', description: 'Aplicativos' }],
  correlation: { '0101': ['115021000'] },
  ...overrides,
})

describe('versionKey', () => {
  it('lê a versão com ponto ou hífen, completa até 3 partes e põe a data no fim', () => {
    expect(versionKey('anexo-b-v1.01-20260122.xlsx')).toEqual([1, 1, 0, 20260122])
    expect(versionKey('anexo_viii-v01-02-00-20261026.xlsx')).toEqual([
      1, 2, 0, 20261026,
    ])
    expect(versionKey('anexoviii_ibscbs_v1-01-00.xlsx')).toEqual([1, 1, 0, 0])
  })
})

describe('findLatestLink', () => {
  it('escolhe a versão mais nova entre as que a página lista', () => {
    const html = page(
      `${BASE}/rtc/anexoviii-correlacaoitemnbsindopcclasstrib_ibscbs_v1-00-00.xlsx`,
      ANEXO_VIII,
      `${BASE}/rtc/anexoviii-correlacaoitemnbsindopcclasstrib_ibscbs_v1-01-00.xlsx`,
      `${BASE}/rtc/anexovii-indop_ibscbs_v1-03-00-nt009.xlsx`
    )
    expect(findLatestLink(html, /anexo[-_]?viii[^/]*\.xlsx$/i)).toBe(ANEXO_VIII)
  })

  it('com a mesma versão, desempata pela data', () => {
    const older = `${BASE}/documentacao-atual/anexo-b-nbs2-lista-servico-nacional-snnfse-v1.01-20251210.xlsx`
    expect(
      findLatestLink(page(older, ANEXO_B), /anexo[-_]b[-_]nbs2[^/]*\.xlsx$/i)
    ).toBe(ANEXO_B)
  })

  it('falha com mensagem clara quando a página não tem o link', () => {
    expect(() => findLatestLink(page(), /anexo[-_]?viii/i)).toThrow(
      'no link matching'
    )
  })
})

describe('diffTables', () => {
  it('lista o que entrou, saiu e mudou de descrição', () => {
    const before = tables()
    const after = tables({
      sources: ['anexo-b-v1.02.xlsx', 'anexo-viii-v01-03-00.xlsx'],
      services: [
        {
          code: '010101',
          description: 'Análise e desenvolvimento.',
          group: null,
        },
        { code: '010301', description: 'Processamento de dados.', group: null },
      ],
      nbs: [
        { code: '115021000', description: 'Aplicativos' },
        { code: '115022000', description: 'Aplicativos personalizados' },
      ],
      correlation: { '0101': ['115021000', '115022000'] },
    })

    const summary = diffTables(before, after)

    expect(summary).toContain('`anexo-b-v1.02.xlsx`')
    expect(summary).toContain('+ `01.03.01` Processamento de dados.')
    expect(summary).toContain('- `01.02.01` Programação.')
    expect(summary).toContain(
      '~ `01.01.01` Análise de sistemas. → Análise e desenvolvimento.'
    )
    expect(summary).toContain('+ `1.1502.20.00` Aplicativos personalizados')
    expect(summary).toContain('Correlação: 1 item mudou')
  })

  it('avisa que removido bloqueia emissão com aquele código', () => {
    const after = tables({ services: [tables().services[0]] })
    expect(diffTables(tables(), after)).toContain('TAX_CODE_NOT_FOUND')
  })
})

describe('runUpdate', () => {
  const pages = {
    [`${BASE}/documentacao-atual`]: page(ANEXO_B),
    [`${BASE}/rtc`]: page(ANEXO_VIII),
  }
  const fetchText = async (url: string) => {
    const html = pages[url as keyof typeof pages]
    if (!html) throw new Error(`unexpected ${url}`)
    return html
  }

  it('não baixa nada quando o portal ainda está nas versões do JSON', async () => {
    let downloads = 0
    const result = await runUpdate({
      current: tables(),
      fetchText,
      download: async () => {
        downloads++
        return '/tmp/x.xlsx'
      },
      build: () => tables(),
    })

    expect(result).toEqual({ changed: false })
    expect(downloads).toBe(0)
  })

  it('com versão nova, baixa as duas planilhas e devolve as tabelas e o resumo', async () => {
    const newB = ANEXO_B.replace('v1.01-20260122', 'v1.02-20261201')
    pages[`${BASE}/documentacao-atual`] = page(ANEXO_B, newB)
    const downloaded: string[] = []
    const next = tables({
      sources: [
        'anexo-b-nbs2-lista-servico-nacional-snnfse-v1.02-20261201.xlsx',
        tables().sources[1],
      ],
    })

    const result = await runUpdate({
      current: tables(),
      fetchText,
      download: async (url) => {
        downloaded.push(url)
        return `/tmp/${url.split('/').pop()}`
      },
      build: () => next,
    })

    expect(downloaded).toEqual([newB, ANEXO_VIII])
    expect(result.changed).toBe(true)
    if (!result.changed) throw new Error('unreachable')
    expect(result.tables).toBe(next)
    expect(result.summary).toContain('v1.02-20261201')
  })

  it('recusa tabela vazia, que indica mudança no layout da planilha', async () => {
    pages[`${BASE}/documentacao-atual`] = page(
      ANEXO_B.replace('v1.01-20260122', 'v1.03-20261215')
    )
    await expect(
      runUpdate({
        current: tables(),
        fetchText,
        download: async () => '/tmp/x.xlsx',
        build: () => tables({ services: [] }),
      })
    ).rejects.toThrow('0 services')
  })
})

describe('diffTables com muita mudança', () => {
  it('corta cada lista em 100 linhas e diz quantas ficaram de fora', () => {
    const services = Array.from({ length: 130 }, (_, i) => ({
      code: String(10101 + i).padStart(6, '0'),
      description: `Serviço ${i}`,
      group: null,
    }))
    const summary = diffTables(tables({ services: [] }), tables({ services }))
    expect(summary).toContain('… e mais 30')
    expect(summary.match(/^\+ `/gm)).toHaveLength(100)
  })
})

describe('findLatestLink com links repetidos', () => {
  it('devolve o link quando a página repete o mesmo arquivo', () => {
    expect(findLatestLink(page(ANEXO_B, ANEXO_B), /anexo[-_]b/i)).toBe(ANEXO_B)
  })
})

describe('fetchWithTimeout', () => {
  it('manda User-Agent de navegador e devolve a resposta', async () => {
    let headers: HeadersInit | undefined
    const fake = (async (_url: string, init?: RequestInit) => {
      headers = init?.headers
      return new Response('ok')
    }) as typeof fetch

    const response = await fetchWithTimeout(ANEXO_B, fake)

    expect(await response.text()).toBe('ok')
    expect(headers).toMatchObject({
      'User-Agent': expect.stringContaining('Mozilla'),
    })
  })

  it('falha com o status quando o portal não responde 2xx', async () => {
    const fake = (async () =>
      new Response('fora', { status: 503 })) as unknown as typeof fetch
    await expect(fetchWithTimeout(ANEXO_B, fake)).rejects.toThrow('→ 503')
  })
})
