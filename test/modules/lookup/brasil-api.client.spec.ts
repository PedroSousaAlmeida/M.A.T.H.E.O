import { describe, expect, it } from 'bun:test'
import type { ConfigService } from '@nestjs/config'
import type { Env } from '@/config/env'
import {
  BrasilApiClient,
  LookupUnavailableError,
  type FetchFn,
} from '@/modules/lookup/brasil-api.client'

// Recorte real da resposta da BrasilAPI (CNPJ de uma MEI fictícia).
const cnpjMei = {
  cnpj: '11222333000181',
  razao_social: 'JOAO DA SILVA 12345678909',
  nome_fantasia: '',
  descricao_situacao_cadastral: 'ATIVA',
  opcao_pelo_mei: true,
  data_opcao_pelo_mei: '2021-03-10',
  data_exclusao_do_mei: null,
  opcao_pelo_simples: true,
  data_opcao_pelo_simples: '2021-03-10',
  data_exclusao_do_simples: null,
  codigo_municipio_ibge: 3550308,
  municipio: 'SAO PAULO',
  uf: 'SP',
  cep: '01310100',
  descricao_tipo_de_logradouro: 'AVENIDA',
  logradouro: 'PAULISTA',
  numero: '1000',
  complemento: 'SALA 1',
  bairro: 'BELA VISTA',
  email: 'Joao@Exemplo.com',
  ddd_telefone_1: '11987654321',
  cnae_fiscal: 6201501,
  cnae_fiscal_descricao:
    'Desenvolvimento de programas de computador sob encomenda',
  natureza_juridica: 'Empresário (Individual)',
  qsa: [{ nome_socio: 'nao deve sair' }],
}

function client(
  respond: (url: string) => Response | Promise<Response>,
  baseUrl = 'https://brasilapi.test/api'
) {
  const calls: string[] = []
  const fetchFn: FetchFn = async (url) => {
    calls.push(url)
    return respond(url)
  }
  const values: Partial<Env> = {
    BRASILAPI_URL: baseUrl,
    BRASILAPI_TIMEOUT_MS: 50,
  }
  const config = {
    get: (key: keyof Env) => values[key],
  } as unknown as ConfigService<Env, true>
  return { api: new BrasilApiClient(config, fetchFn), calls }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

describe('BrasilApiClient', () => {
  it('consulta o CNPJ e traduz para os campos do MATHEO', async () => {
    const { api, calls } = client(() => json(cnpjMei))
    const data = await api.cnpj('11222333000181')

    expect(calls).toEqual(['https://brasilapi.test/api/cnpj/v1/11222333000181'])
    expect(data).toEqual({
      cnpj: '11222333000181',
      razaoSocial: 'JOAO DA SILVA 12345678909',
      nomeFantasia: null,
      situacaoCadastral: 'ATIVA',
      mei: { optante: true, dataOpcao: '2021-03-10', dataExclusao: null },
      simples: { optante: true, dataOpcao: '2021-03-10', dataExclusao: null },
      codigoMunicipio: '3550308',
      municipio: 'SAO PAULO',
      uf: 'SP',
      endereco: {
        cep: '01310100',
        logradouro: 'AVENIDA PAULISTA',
        numero: '1000',
        complemento: 'SALA 1',
        bairro: 'BELA VISTA',
      },
      email: 'joao@exemplo.com',
      telefone: '11987654321',
      cnaePrincipal: {
        codigo: '6201501',
        descricao: 'Desenvolvimento de programas de computador sob encomenda',
      },
      naturezaJuridica: 'Empresário (Individual)',
    })
  })

  it('não repassa sócios (QSA) nem campos fora do recorte', async () => {
    const { api } = client(() => json(cnpjMei))
    const data = await api.cnpj('11222333000181')
    expect(JSON.stringify(data)).not.toContain('nao deve sair')
  })

  it('telefone fora do formato de 10 ou 11 dígitos e município ausente viram null', async () => {
    const { api } = client(() =>
      json({ ...cnpjMei, ddd_telefone_1: '123', codigo_municipio_ibge: null })
    )
    const data = await api.cnpj('11222333000181')
    expect(data?.telefone).toBeNull()
    expect(data?.codigoMunicipio).toBeNull()
  })

  it('aceita URL base com barra no final', async () => {
    const { api, calls } = client(
      () => json(cnpjMei),
      'https://brasilapi.test/api/'
    )
    await api.cnpj('11222333000181')
    expect(calls[0]).toBe('https://brasilapi.test/api/cnpj/v1/11222333000181')
  })

  it('CNPJ que a BrasilAPI não conhece (404) devolve null', async () => {
    const { api } = client(() => json({ message: 'CNPJ não encontrado' }, 404))
    expect(await api.cnpj('11222333000181')).toBeNull()
  })

  it('erro 5xx, rede fora ou resposta fora do formato viram LookupUnavailableError', async () => {
    const casos: (() => Response | Promise<Response>)[] = [
      () => json({ message: 'erro' }, 502),
      () => Promise.reject(new TypeError('fetch failed')),
      () => json({ sem: 'campos' }),
      () => new Response('<html>', { status: 200 }),
    ]
    for (const caso of casos) {
      const { api } = client(caso)
      await expect(api.cnpj('11222333000181')).rejects.toBeInstanceOf(
        LookupUnavailableError
      )
    }
  })

  it('timeout aborta a chamada e vira LookupUnavailableError', async () => {
    const values: Partial<Env> = {
      BRASILAPI_URL: 'https://brasilapi.test/api',
      BRASILAPI_TIMEOUT_MS: 20,
    }
    const config = {
      get: (key: keyof Env) => values[key],
    } as unknown as ConfigService<Env, true>
    const lento: FetchFn = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason))
      })
    const api = new BrasilApiClient(config, lento)
    await expect(api.cnpj('11222333000181')).rejects.toBeInstanceOf(
      LookupUnavailableError
    )
  })

  it('consulta o CEP e traz o código IBGE da cidade', async () => {
    const { api, calls } = client(() =>
      json({
        cep: '01310100',
        state: 'SP',
        city: 'São Paulo',
        neighborhood: 'Bela Vista',
        street: 'Avenida Paulista',
        service: 'open-cep',
        ibge: { city: '3550308', state: '35' },
      })
    )
    expect(await api.cep('01310100')).toEqual({
      cep: '01310100',
      uf: 'SP',
      cidade: 'São Paulo',
      bairro: 'Bela Vista',
      logradouro: 'Avenida Paulista',
      codigoMunicipio: '3550308',
    })
    expect(calls[0]).toBe('https://brasilapi.test/api/cep/v2/01310100')
  })

  it('CEP inexistente (404) devolve null', async () => {
    const { api } = client(() => json({ message: 'not found' }, 404))
    expect(await api.cep('00000000')).toBeNull()
  })

  it('lista os municípios da UF com o código IBGE', async () => {
    const { api, calls } = client(() =>
      json([
        { nome: 'ADAMANTINA', codigo_ibge: '3500105' },
        { nome: 'ADOLFO', codigo_ibge: '3500204' },
      ])
    )
    expect(await api.municipios('SP')).toEqual([
      { codigo: '3500105', nome: 'ADAMANTINA' },
      { codigo: '3500204', nome: 'ADOLFO' },
    ])
    expect(calls[0]).toBe('https://brasilapi.test/api/ibge/municipios/v1/SP')
  })
})
