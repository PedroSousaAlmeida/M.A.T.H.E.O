import { ThrottlerStorageService, type ThrottlerStorage } from '@nestjs/throttler'

/**
 * Storage do throttler que o e2e zera entre os testes. Todos os testes saem do
 * mesmo IP: sem o reset, a ordem deles decide quem leva 429. Por dentro é o
 * mesmo storage em memória do Nest, recriado a cada reset().
 */
export class ResettableThrottlerStorage implements ThrottlerStorage {
  private inner = new ThrottlerStorageService()

  increment(...args: Parameters<ThrottlerStorage['increment']>) {
    return this.inner.increment(...args)
  }

  reset() {
    this.inner.onApplicationShutdown()
    this.inner = new ThrottlerStorageService()
  }
}
