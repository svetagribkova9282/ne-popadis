const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim() ?? ''
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ?? ''

export function isSupabaseSecretKey(key) {
  if (/sb_secret_|service_role/i.test(key)) return true
  const jwtPayload = key.split('.')[1]
  if (!jwtPayload) return false
  try {
    const normalizedPayload = jwtPayload.replace(/-/g, '+').replace(/_/g, '/')
    const paddedPayload = normalizedPayload + '='.repeat((4 - normalizedPayload.length % 4) % 4)
    return JSON.parse(atob(paddedPayload)).role === 'service_role'
  } catch {
    return false
  }
}

function getConfigurationError() {
  if (!supabaseUrl || !supabasePublishableKey) {
    return 'Добавьте VITE_SUPABASE_URL и VITE_SUPABASE_PUBLISHABLE_KEY в .env.local, чтобы использовать вход по email.'
  }

  try {
    const url = new URL(supabaseUrl)
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)
    if (url.protocol !== 'https:' && !localHttp) {
      return 'Адрес Supabase должен использовать HTTPS (HTTP разрешен только для локального Supabase).'
    }
  } catch {
    return 'VITE_SUPABASE_URL должен содержать корректный адрес проекта Supabase.'
  }

  if (isSupabaseSecretKey(supabasePublishableKey)) {
    return 'Для браузера используйте publishable key. Secret и service_role ключи нельзя помещать в приложение.'
  }

  return ''
}

export const supabaseConfigError = getConfigurationError()

const earlyRecoverySessions = new WeakMap()
const observedClients = new WeakSet()

export function registerEarlyRecoveryObserver(client) {
  if (!client || observedClients.has(client)) return
  observedClients.add(client)
  client.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY' && session?.user?.id) {
      earlyRecoverySessions.set(client, session)
    } else if (event === 'SIGNED_OUT') {
      earlyRecoverySessions.delete(client)
    }
  })
}

export function createClientWithRecoveryObserver(createClient, ...args) {
  const client = createClient(...args)
  registerEarlyRecoveryObserver(client)
  return client
}

export function consumeEarlyRecoverySession(client) {
  const session = earlyRecoverySessions.get(client) ?? null
  earlyRecoverySessions.delete(client)
  return session
}

export function createRetryableClientLoader(loadClient) {
  let clientPromise
  return function load() {
    if (!clientPromise) {
      clientPromise = Promise.resolve().then(loadClient).catch((error) => {
        // A transient chunk/network failure must not poison the singleton for the
        // rest of this page lifetime. A later mount can retry the import.
        clientPromise = undefined
        throw error
      })
    }
    return clientPromise
  }
}

const loadSupabaseClient = createRetryableClientLoader(() =>
  import('@supabase/supabase-js').then(({ createClient }) => createClientWithRecoveryObserver(
    createClient,
    supabaseUrl,
    supabasePublishableKey,
    {
      auth: {
        autoRefreshToken: true,
        detectSessionInUrl: true,
        persistSession: true,
      },
    },
  )),
)

export function getSupabaseClient() {
  if (supabaseConfigError) return Promise.resolve(null)
  return loadSupabaseClient()
}
