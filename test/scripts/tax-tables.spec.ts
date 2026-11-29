import { describe, expect, it } from 'bun:test'
import {
  parseCorrelation,
  parseNbs,
  parseServices,
  parseSharedStrings,
  parseSheetXml,
} from '../../scripts/tax-tables'

describe('parseSheetXml', () => {
  it('lê texto compartilhado, número e célula vazia na coluna certa', () => {
    const shared = ['CÓDIGO', 'Programação.']
    const xml =
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c></row>' +
      '<row r="2"><c r="A2"><v>10201</v></c><c r="C2" t="s"><v>1</v></c></row>' +
      '<row r="3"><c r="B3" t="inlineStr"><is><t>solto</t></is></c></row>' +
      '</sheetData></worksheet>'

    expect(parseSheetXml(xml, shared)).toEqual([
      ['CÓDIGO'],
      ['10201', null, 'Programação.'],
      [null, 'solto'],
    ])
  })
})

describe('parseSharedStrings', () => {
  it('junta os trechos formatados e ignora o texto fonético (rPh)', () => {
    const xml =
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<si><t>Simples</t></si>' +
      '<si><r><t>Servi</t></r><r><t>ço</t></r><rPh sb="0" eb="1"><t>セ</t></rPh></si>' +
      '</sst>'

    expect(parseSharedStrings(xml)).toEqual(['Simples', 'Serviço'])
  })
})

describe('parseSheetXml sem referência de célula', () => {
  it('põe a célula sem r na coluna seguinte à anterior', () => {
    const xml =
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row><c><v>1</v></c><c><v>2</v></c><c r="D1"><v>4</v></c><c><v>5</v></c></row>' +
      '</sheetData></worksheet>'

    expect(parseSheetXml(xml, [])).toEqual([['1', '2', null, '4', '5']])
  })
})

describe('parseServices', () => {
  it('guarda só as linhas com código, com 6 dígitos e o grupo do item', () => {
    const rows = [
      [
        'CÓDIGO DE TRIBUTAÇÃO NACIONAL',
        'ITEM',
        'SUBITEM',
        'DESDOBRO',
        'DESCRIÇÃO',
      ],
      [null, '1', '0', '0', 'Serviços de Informática e congêneres.'],
      [null, '1', '1', '0', 'Análise e desenvolvimento de sistemas.'],
      ['10101', '1', '1', '1', 'Análise e desenvolvimento de sistemas.'],
      ['990101', '99', '1', '1', ' Outros serviços. '],
    ]

    expect(parseServices(rows)).toEqual([
      {
        code: '010101',
        description: 'Análise e desenvolvimento de sistemas.',
        group: 'Serviços de Informática e congêneres.',
      },
      { code: '990101', description: 'Outros serviços.', group: null },
    ])
  })
})

describe('parseNbs', () => {
  it('guarda só as folhas de 9 dígitos, sem pontos nem espaços', () => {
    const rows = [
      ['CÓDIGO NBS', 'DESCRIÇÃO'],
      ['10101', 'Serviços de construção de edificações'],
      ['1.0101.1', 'Edificações residenciais'],
      ['1.0101.11.00 ', 'Edificações de um e dois pavimentos'],
      ['1.0101.11.1', 'Cabeçalho de 8 dígitos'],
    ]

    expect(parseNbs(rows)).toEqual([
      { code: '101011100', description: 'Edificações de um e dois pavimentos' },
    ])
  })
})

describe('linhas sem descrição', () => {
  it('descarta NBS e serviço sem descrição (a NBS 9.9999.99.99 vem vazia)', () => {
    expect(
      parseNbs([
        ['CÓDIGO NBS', 'DESCRIÇÃO'],
        ['9.9999.99.99', null],
      ])
    ).toEqual([])
    expect(
      parseServices([
        ['CÓDIGO', 'ITEM', 'SUBITEM', 'DESDOBRO', 'DESCRIÇÃO'],
        ['990101', '99', '1', '1', '  '],
      ])
    ).toEqual([])
  })
})

describe('parseSheetXml com coluna fora do limite', () => {
  it('recusa referência além da última coluna do Excel (XFD)', () => {
    const xml =
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row r="1"><c r="ZZZZZZZ1"><v>1</v></c></row>' +
      '</sheetData></worksheet>'

    expect(() => parseSheetXml(xml, [])).toThrow('cell ZZZZZZZ1 is beyond XFD')
  })
})

describe('parseCorrelation', () => {
  it('repete o item da LC 116 nas linhas seguintes até o próximo', () => {
    const rows = [
      ['Item LC 116', 'Descrição Item', 'NBS'],
      ['01.01', 'Análise', '1.1502.10.00'],
      [null, null, '1.1502.20.00'],
      [null, null, null],
      ['01.02', 'Programação', '1.1502.30.00'],
      ['99.02.01', 'Bens imateriais', '1.1103.10.00'],
      ['99.01.01', 'Sem NBS', null],
    ]

    expect(parseCorrelation(rows)).toEqual({
      '0101': ['115021000', '115022000'],
      '0102': ['115023000'],
      '990201': ['111031000'],
    })
  })

  it('não repete NBS que aparece duas vezes no mesmo item', () => {
    const rows = [
      ['Item LC 116', 'Descrição Item', 'NBS'],
      ['01.01', 'Análise', '1.1502.10.00'],
      [null, null, '1.1502.10.00'],
    ]

    expect(parseCorrelation(rows)).toEqual({ '0101': ['115021000'] })
  })
})
