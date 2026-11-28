import { ApiProperty } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsIn, Matches } from 'class-validator'
import { IsCnpj } from '../../../common/validators/document'

export const UFS = [
  'AC',
  'AL',
  'AM',
  'AP',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MG',
  'MS',
  'MT',
  'PA',
  'PB',
  'PE',
  'PI',
  'PR',
  'RJ',
  'RN',
  'RO',
  'RR',
  'RS',
  'SC',
  'SE',
  'SP',
  'TO',
] as const

/**
 * Aceita com ou sem máscara: tira só espaço, ponto, hífen e barra. Qualquer
 * outro caractere continua lá e o validador recusa com 400 (nada de "limpar"
 * letras em silêncio).
 */
const stripMask = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.replace(/[\s./-]/g, '') : value

export class CnpjLookupQueryDto {
  @ApiProperty({
    example: '11222333000181',
    description: 'CNPJ, com ou sem máscara; o dígito verificador é conferido',
  })
  @Transform(stripMask)
  @IsCnpj()
  cnpj: string
}

export class CepLookupQueryDto {
  @ApiProperty({ example: '01310100', description: 'CEP, com ou sem máscara' })
  @Transform(stripMask)
  @Matches(/^\d{8}$/, { message: 'cep must have 8 digits' })
  cep: string
}

export class MunicipiosQueryDto {
  @ApiProperty({ example: 'SP', enum: UFS })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value
  )
  @IsIn(UFS, { message: 'uf must be a Brazilian state (e.g. SP)' })
  uf: string
}
