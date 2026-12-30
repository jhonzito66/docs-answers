export type AnswersConfig = { mode: 'passages' } | { mode: 'live'; apiKey: string }

/** Only ANSWERS=live can spend money: having a key is not enough. No message may contain a value from the environment. */
function answersConfig(env: NodeJS.ProcessEnv): AnswersConfig {
  const mode = env.ANSWERS || 'passages' // Compose passes an unset variable as an empty string.
  if (mode === 'passages') return { mode }
  if (mode !== 'live') throw new Error('ANSWERS must be "passages" or "live"')
  const apiKey = env.ANTHROPIC_API_KEY?.trim()
  if (!apiKey) throw new Error('ANSWERS=live needs ANTHROPIC_API_KEY. Set it in your shell, or remove ANSWERS to see passages only.')
  return { mode, apiKey }
}

export function readConfig(env: NodeJS.ProcessEnv = process.env) {
  const answers = answersConfig(env)
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is not set')
  const port = env.PORT || '3200'
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('PORT must be a whole number from 1 to 65535')
  return {
    answers,
    databaseUrl: env.DATABASE_URL,
    host: env.HOST || '127.0.0.1', // Reachable only from this computer unless HOST says otherwise: there is no login.
    port: Number(port),
  }
}
