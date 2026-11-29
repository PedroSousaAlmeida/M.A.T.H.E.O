/**
 * Confere se o Portal da NFS-e publicou versão nova do Anexo B ou do Anexo VIII.
 * Se publicou, baixa as planilhas, regenera o JSON das tabelas e escreve um
 * resumo em Markdown do que mudou, para virar a descrição do PR.
 *
 * Usage: bun run tax-tables:update [--summary <arquivo.md>]
 * Roda toda semana pelo workflow .github/workflows/tax-tables.yml. Nunca troca
 * a tabela sozinho em produção: o resultado sempre passa por um PR revisado.
 */
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import {
  formatNbsCode,
  formatServiceCode,
  type TaxTables,
} from '../src/modules/tax-codes/tax-tables'
import { buildTaxTables, OUTPUT_PATH } from './tax-tables'

const BASE = 'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica'
const SOURCES = [
  {
    page: `${BASE}/documentacao-atual`,
    pattern: /anexo[-_]b[-_]nbs2[^/]*\.xlsx$/i,
  },
  { page: `${BASE}/rtc`, pattern: /anexo[-_]?viii[^/]*\.xlsx$/i },
] as const
const MAX_LINES = 100
const FETCH_TIMEOUT_MS = 60_000

/**
 * Chave de ordenação do nome do arquivo: a versão (v1.01, v01-02-00) completada
 * até 3 partes e, no fim, a data AAAAMMDD (0 quando não tem).
 */
export function versionKey(name: string): number[] {
  const version = name.match(/v(\d{1,3}(?:[.-]\d{1,3}(?!\d))+)/i)?.[1] ?? '0'
  const parts = version.split(/[.-]/).map(Number)
  while (parts.length < 3) parts.push(0)
  const date = name.match(/(?<!\d)(\d{8})(?!\d)/)?.[1]
  return [...parts, date ? Number(date) : 0]
}

function compareKeys(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/** O link .xlsx mais novo da página que casa com o padrão. */
export function findLatestLink(html: string, pattern: RegExp): string {
  const links = [...html.matchAll(/href="([^"]+)"/g)]
    .map((match) => match[1])
    .filter((url) => pattern.test(url))
  if (links.length === 0) throw new Error(`no link matching ${pattern}`)
  return links.sort((a, b) =>
    compareKeys(versionKey(basename(a)), versionKey(basename(b)))
  )[links.length - 1]
}

function capped(lines: string[]): string[] {
  if (lines.length <= MAX_LINES) return lines
  return [...lines.slice(0, MAX_LINES), `… e mais ${lines.length - MAX_LINES}`]
}

function diffEntries(
  before: { code: string; description: string }[],
  after: { code: string; description: string }[],
  format: (code: string) => string
): { lines: string[]; removed: number } {
  const old = new Map(before.map((e) => [e.code, e.description]))
  const next = new Map(after.map((e) => [e.code, e.description]))
  const lines: string[] = []
  let removed = 0
  for (const [code, description] of next) {
    const previous = old.get(code)
    if (previous === undefined) lines.push(`+ \`${format(code)}\` ${description}`)
    else if (previous !== description)
      lines.push(`~ \`${format(code)}\` ${previous} → ${description}`)
  }
  for (const [code, description] of old) {
    if (!next.has(code)) {
      removed++
      lines.push(`- \`${format(code)}\` ${description}`)
    }
  }
  return { lines, removed }
}

function section(title: string, lines: string[]): string[] {
  return [
    `### ${title}`,
    '',
    ...(lines.length ? ['```diff', ...capped(lines), '```'] : ['Sem mudanças.']),
    '',
  ]
}

/** Resumo em Markdown do que mudou entre duas versões das tabelas. */
export function diffTables(before: TaxTables, after: TaxTables): string {
  const services = diffEntries(before.services, after.services, formatServiceCode)
  const nbs = diffEntries(before.nbs, after.nbs, formatNbsCode)
  const keys = new Set([
    ...Object.keys(before.correlation),
    ...Object.keys(after.correlation),
  ])
  const correlationChanged = [...keys].filter(
    (key) =>
      JSON.stringify(before.correlation[key] ?? []) !==
      JSON.stringify(after.correlation[key] ?? [])
  ).length

  const out = [
    '## Tabelas oficiais da NFS-e',
    '',
    'Fontes:',
    ...after.sources.map((source, i) =>
      before.sources[i] === source ?
        `- \`${source}\` (sem mudança)`
      : `- \`${before.sources[i] ?? '—'}\` → \`${source}\``
    ),
    '',
    `Totais: ${after.services.length} serviços (antes ${before.services.length}), ${after.nbs.length} NBS (antes ${before.nbs.length}).`,
    '',
    ...section('Códigos de tributação (Anexo B)', services.lines),
    ...section('NBS (Anexo B)', nbs.lines),
    `Correlação: ${correlationChanged} ${correlationChanged === 1 ? 'item mudou' : 'itens mudaram'}.`,
  ]
  if (services.removed + nbs.removed > 0) {
    out.push(
      '',
      `> **Atenção:** ${services.removed} código(s) de tributação e ${nbs.removed} NBS saíram da tabela. Depois do merge, emitir com eles dá 422 \`TAX_CODE_NOT_FOUND\` / \`NBS_CODE_NOT_FOUND\`, e a tela de nova nota deixa de preencher o serviço da última nota quando ele saiu.`
    )
  }
  return `${out.join('\n')}\n`
}

export interface UpdateDeps {
  current: TaxTables
  fetchText(url: string): Promise<string>
  /** Baixa o arquivo e devolve o caminho local, com o mesmo nome do link. */
  download(url: string): Promise<string>
  build(anexoB: string, anexoViii: string): TaxTables
}

export type UpdateResult =
  { changed: false } | { changed: true; tables: TaxTables; summary: string }

export async function runUpdate(deps: UpdateDeps): Promise<UpdateResult> {
  const links = await Promise.all(
    SOURCES.map(async ({ page, pattern }) =>
      findLatestLink(await deps.fetchText(page), pattern)
    )
  )
  const names = links.map((link) => basename(link))
  if (names.every((name, i) => deps.current.sources[i] === name)) {
    return { changed: false }
  }
  const [anexoB, anexoViii] = await Promise.all(links.map(deps.download))
  const tables = deps.build(anexoB, anexoViii)
  const counts = {
    services: tables.services.length,
    NBS: tables.nbs.length,
    'correlated items': Object.keys(tables.correlation).length,
  }
  if (Object.values(counts).some((n) => n === 0)) {
    // Tabela vazia quase sempre é planilha com layout novo: melhor falhar do
    // que abrir um PR que bloquearia toda emissão.
    throw new Error(
      `refusing the new tables: ${Object.entries(counts)
        .map(([name, n]) => `${n} ${name}`)
        .join(', ')}`
    )
  }
  return { changed: true, tables, summary: diffTables(deps.current, tables) }
}

export async function fetchWithTimeout(
  url: string,
  fetchFn: typeof fetch = fetch
): Promise<Response> {
  const response = await fetchFn(url, {
    // O portal recusa clientes sem User-Agent de navegador.
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; matheo-tax-tables)' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`GET ${url} → ${response.status}`)
  return response
}

if (import.meta.main) {
  const summaryIndex = process.argv.indexOf('--summary')
  const summaryPath =
    summaryIndex > -1 ? process.argv[summaryIndex + 1] : undefined
  const dir = mkdtempSync(join(tmpdir(), 'tax-tables-'))
  const result = await runUpdate({
    current: JSON.parse(readFileSync(OUTPUT_PATH, 'utf8')) as TaxTables,
    fetchText: async (url) => (await fetchWithTimeout(url)).text(),
    download: async (url) => {
      const file = join(dir, basename(url))
      const body = await (await fetchWithTimeout(url)).arrayBuffer()
      writeFileSync(file, Buffer.from(body))
      return file
    },
    build: buildTaxTables,
  })
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `changed=${result.changed}\n`)
  }
  if (!result.changed) {
    console.log('Official tables are up to date.')
  } else {
    writeFileSync(OUTPUT_PATH, `${JSON.stringify(result.tables, null, 2)}\n`)
    if (summaryPath) writeFileSync(summaryPath, result.summary)
    console.log(result.summary)
  }
}
