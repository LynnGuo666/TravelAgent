import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const aad = Buffer.from('travel-agent/provider-credentials/v1')
const required = () => new Error('请配置独立的 TRAVEL_CREDENTIAL_KEY，格式为 64 位十六进制随机值。')

// Only service processes receive this key. Do not reuse login or API credentials.
// Database backups contain an authenticated envelope, never plaintext provider keys.
export function credentialVault(secret?: string) {
  if (secret && !/^[a-f0-9]{64}$/i.test(secret)) throw required()
  const key = secret ? Buffer.from(secret, 'hex') : null
  return {
    enabled: !!key,
    seal(values: Record<string, string>) {
      if (!Object.keys(values).length) return null
      if (!key) throw required()
      const nonce = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, nonce)
      cipher.setAAD(aad)
      const body = Buffer.concat([cipher.update(JSON.stringify(values), 'utf8'), cipher.final()])
      return 'v1.' + Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64url')
    },
    open(envelope: string | null): Record<string, string> {
      if (!envelope) return {}
      if (!key) throw required()
      try {
        if (!/^v1\.[A-Za-z0-9_-]+$/.test(envelope)) throw new Error()
        const data = Buffer.from(envelope.slice(3), 'base64url')
        const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
        decipher.setAAD(aad)
        decipher.setAuthTag(data.subarray(12, 28))
        const values = JSON.parse(
          Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString(),
        )
        if (
          !values ||
          Array.isArray(values) ||
          typeof values !== 'object' ||
          Object.values(values).some((v) => typeof v !== 'string')
        )
          throw new Error()
        return values
      } catch {
        throw new Error('无法读取已保存的供应商配置，请核对 TRAVEL_CREDENTIAL_KEY。')
      }
    },
  }
}
