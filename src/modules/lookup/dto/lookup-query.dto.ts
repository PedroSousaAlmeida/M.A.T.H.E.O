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

/** Aceita com ou sem máscara; a consulta usa só os dígitos. */
const digitsOnly = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.replace(/\D/g, '') : value

export class CnpjLookupQueryDto {
  @ApiProperty({
    example: '11222333000181',
    description: 'CNPJ, com ou sem máscara; o dígito verificador é conferido',
  })
  @Transform(digitsOnly)
  @IsCnpj()
  cnpj: string
}

export class CepLookupQueryDto {
  @ApiProperty({ example: '01310100', description: 'CEP, com ou sem máscara' })
  @Transform(digitsOnly)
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
