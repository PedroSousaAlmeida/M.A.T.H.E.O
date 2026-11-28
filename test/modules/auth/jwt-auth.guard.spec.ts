import { beforeAll, describe, expect, it } from 'bun:test'
import {
  ExecutionContext,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Reflector } from '@nestjs/core'
import {
  SignJWT,
  generateKeyPair,
  type CryptoKey,
  type JWTVerifyGetKey,
} from 'jose'
import { JwtAuthGuard } from '@/modules/auth/jwt-auth.guard'
import { IS_PUBLIC_KEY } from '@/modules/auth/public.decorator'
import type { Env } from '@/config/env'

const ISSUER = 'http://localhost:3001/oidc'
const AUDIENCE = 'https://api.matheo.local'

let privateKey: CryptoKey
let publicKey: CryptoKey
let otherPrivateKey: CryptoKey

type FakeRequest = { headers: { authorization?: string }; user?: { id: string } }

function contextFor(authorization?: string): {
  ctx: ExecutionContext
  request: FakeRequest
} {
  const request: FakeRequest = { headers: authorization ? { authorization } : {} }
  const ctx = {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => 'handler',
    getClass: () => 'class',
  } as unknown as ExecutionContext
  return { ctx, request }
}

function buildGuard(
  isPublic = false,
  jwks: JWTVerifyGetKey = async () => publicKey
) {
  const config = {
    get: (key: string) =>
      key === 'LOGTO_ENDPOINT' ? 'http://localhost:3001' : AUDIENCE,
  } as unknown as ConfigService<Env, true>
  const reflector = {
    getAllAndOverride: (key: string) =>
      key === IS_PUBLIC_KEY ? isPublic : undefined,
  } as unknown as Reflector
  return new JwtAuthGuard(config, reflector, jwks)
}

async function token(
  overrides: {
    issuer?: string
    audience?: string
    key?: CryptoKey
    exp?: string
    sub?: string
  } = {}
) {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES384' })
    .setIssuer(overrides.issuer ?? ISSUER)
    .setAudience(overrides.audience ?? AUDIENCE)
    .setSubject(overrides.sub ?? 'user-123')
    .setIssuedAt()
    .setExpirationTime(overrides.exp ?? '1h')
    .sign(overrides.key ?? privateKey)
}

describe('JwtAuthGuard', () => {
  beforeAll(async () => {
    ;({ privateKey, publicKey } = await generateKeyPair('ES384'))
    ;({ privateKey: otherPrivateKey } = await generateKeyPair('ES384'))
  })

  it('accepts a valid token and sets request.user.id from sub', async () => {
    const { ctx, request } = contextFor(`Bearer ${await token()}`)
    await expect(buildGuard().canActivate(ctx)).resolves.toBe(true)
    expect(request.user).toEqual({ id: 'user-123' })
  })

  it('rejects a missing Authorization header', async () => {
    const { ctx } = contextFor(undefined)
    await expect(buildGuard().canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })

  it('rejects a token signed by another key', async () => {
    const { ctx } = contextFor(`Bearer ${await token({ key: otherPrivateKey })}`)
    await expect(buildGuard().canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })

  it('rejects an expired token', async () => {
    const { ctx } = contextFor(`Bearer ${await token({ exp: '-10s' })}`)
    await expect(buildGuard().canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })

  it('rejects wrong issuer and wrong audience', async () => {
    const a = contextFor(`Bearer ${await token({ issuer: 'http://evil/oidc' })}`)
    const b = contextFor(`Bearer ${await token({ audience: 'https://other' })}`)
    await expect(buildGuard().canActivate(a.ctx)).rejects.toBeInstanceOf(
      UnauthorizedException
    )
    await expect(buildGuard().canActivate(b.ctx)).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })

  it('lets @Public() routes through without a token', async () => {
    const { ctx } = contextFor(undefined)
    await expect(buildGuard(true).canActivate(ctx)).resolves.toBe(true)
  })

  it('rejects with ServiceUnavailableException when the key getter fails (e.g. JWKS fetch/network error)', async () => {
    const failingJwks: JWTVerifyGetKey = async () => {
      throw new Error('ECONNREFUSED')
    }
    const { ctx } = contextFor(`Bearer ${await token()}`)
    await expect(
      buildGuard(false, failingJwks).canActivate(ctx)
    ).rejects.toBeInstanceOf(ServiceUnavailableException)
  })
})
