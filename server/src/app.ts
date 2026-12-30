import fastifyStatic from '@fastify/static'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox'
import fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import { join } from 'node:path'
import pg from 'pg'
import { answerRoutes, type AnswerDeps } from './answers.ts'
import { documentRoutes } from './documents.ts'
import { errorSchema, healthSchema, HttpError, limits, metaSchema } from './schema.ts'
import { DEFAULT_SEARCH, searchRoutes } from './search.ts'

/** What may be logged of an unexpected error. Its message, and "detail" from PostgreSQL, can hold the text of a document. */
export function loggable(error: Error & { code?: string }) {
  if (error instanceof pg.DatabaseError) return { code: error.code, constraint: error.constraint }
  // The stack starts with the message, and a line of the message can look like a line of code.
  const stack = error.stack?.includes(error.message) ? error.stack.replace(error.message, '') : undefined
  const at = stack?.split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 5)
  return { name: error.name, code: error.code, at }
}

function sendError(error: Error & { statusCode?: number; code?: string; validation?: unknown }, request: FastifyRequest, reply: FastifyReply) {
  const send = (status: number, code: string, message: string, details?: unknown) =>
    reply.code(status).send({ error: { code, message, details } })

  if (error instanceof HttpError) return send(error.statusCode, error.code, error.message, error.details)
  if (error.validation) return send(400, 'invalid_request', error.message)
  if (error.statusCode === 413) return send(413, 'text_too_large', `This request is too large. A document can have at most ${limits.documentBytes / 1000} KB.`)
  // Fastify's own errors, such as a body that is not JSON.
  if (error.statusCode && error.statusCode < 500) return send(error.statusCode, 'bad_request', error.message)
  request.log.error({ err: error }, 'Request failed')
  return send(500, 'internal', 'Something went wrong on the server. Try again.')
}

/** The built web page, from the absolute path of its folder. */
function webRoutes(app: FastifyInstance, root: string) {
  app.register(fastifyStatic, {
    root,
    wildcard: false, // One route per file found at the start: no other path can reach the disk.
    setHeaders(reply, path) {
      // Vite puts a hash of the content in these names. The other files keep the default: ask every time if they changed.
      if (path.startsWith(join(root, 'assets/'))) reply.header('Cache-Control', 'public, max-age=31536000, immutable')
    },
  })
}

const systemRoutes: FastifyPluginAsyncTypebox<AnswerDeps> = async (app, deps) => {
  app.get('/health', {
    logLevel: 'warn', // Docker asks every few seconds: a good answer is not worth two lines.
    schema: {
      summary: 'Check that the database answers',
      description: 'Errors: 503 `database_unavailable`.',
      response: { 200: healthSchema, '5xx': errorSchema },
    },
  }, async (request) => {
    await deps.pool.query('SELECT 1').catch(() => {
      request.log.warn('The database does not answer')
      throw new HttpError(503, 'database_unavailable', 'The database does not answer.')
    })
    return { status: 'ok' as const }
  })

  app.get('/meta', {
    schema: { summary: 'How this copy is set up, and its limits', response: { 200: metaSchema } },
  }, async () => ({
    mode: deps.mode, answerModel: deps.mode === 'live' ? deps.claude.model : null, defaultSearch: DEFAULT_SEARCH, limits,
  }))

  app.get('/openapi.json', { schema: { summary: 'This description of the API' } }, async () => app.swagger())
}

/** `log` receives one line of JSON per event. Without it, nothing is logged. Without `webRoot`, only the API is served. */
export function createApp(deps: AnswerDeps, log?: { write(line: string): void }, webRoot?: string) {
  const app = fastify({
    logger: log ? {
      stream: log,
      serializers: {
        // Without the query string: a person may put a question there by mistake.
        req: ({ method, url }) => ({ method, url: url?.split('?')[0] }),
        err: loggable as (error: Error) => ReturnType<typeof loggable> & { type: string; message: string; stack: string },
      },
    } : false,
    // JSON can write one byte of text as six (\u0001). The limit of the text itself is checked later.
    bodyLimit: limits.documentBytes * 6 + 10_000,
    // By default, Fastify would turn null into "" and drop unknown fields without a word.
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
    // Errors before routing, such as a malformed URL.
    frameworkErrors: (...args) => void sendError(...args),
    requestTimeout: 60_000, // A client that stops sending is cut off.
  })
  app.setErrorHandler(sendError)
  app.setNotFoundHandler(() => {
    throw new HttpError(404, 'not_found', 'This address does not exist.')
  })

  // close() ends the connections that are idle at that moment. Without this, a browser that was still waiting for an answer
  // would then keep its connection, and the server, open.
  app.addHook('preClose', async () => {
    setInterval(() => app.server.closeIdleConnections(), 200).unref()
  })

  app.addHook('onRequest', async (request, reply) => {
    reply.headers({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; " +
        "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    })
    const { origin, host } = request.headers
    // A hostile domain can resolve to 127.0.0.1. The browser then treats this server as part of that site, but still sends its name.
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host ?? '')) {
      throw new HttpError(403, 'unknown_host', 'Open this app at localhost.')
    }
    // Browsers send Origin with every cross-site POST. Without one it is not a browser, for example curl.
    if (!['GET', 'HEAD'].includes(request.method) && origin !== undefined && origin.replace(/^https?:\/\//, '') !== host) {
      throw new HttpError(403, 'cross_site', 'Requests from other websites are refused.')
    }
  })

  // Only JSON: a browser asks permission before it sends that to another site. Text that is not UTF-8 is refused here,
  // because Fastify would replace each wrong byte without a word.
  app.removeAllContentTypeParsers()
  const parseJson = app.getDefaultJsonParser('error', 'error')
  app.addContentTypeParser<Buffer>('application/json', { parseAs: 'buffer' }, (request, body, done) => {
    let json: string
    try {
      json = new TextDecoder('utf-8', { fatal: true }).decode(body)
    } catch {
      return done(new HttpError(400, 'not_utf8', 'This is not a text in UTF-8.'))
    }
    void parseJson(request, json, done)
  })

  app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Docs Answers',
        version: '1',
        description: 'Every error has the form `{ error: { code, message, details? } }`. There is no login: it is made for one person on one computer. ' +
          'Any request can get 403 `unknown_host` (use localhost) or 403 `cross_site` (sent by another website).',
      },
    },
  })
  app.register(swaggerUi, {
    routePrefix: '/docs',
    // The page has inline styles and an image inside its CSS.
    staticCSP: "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'self'",
  })
  app.register(systemRoutes, { ...deps, prefix: '/api/v1' })
  app.register(documentRoutes, { ...deps, prefix: '/api/v1' })
  app.register(searchRoutes, { ...deps, prefix: '/api/v1' })
  app.register(answerRoutes, { ...deps, prefix: '/api/v1' })
  if (webRoot) webRoutes(app, webRoot)
  return app
}
