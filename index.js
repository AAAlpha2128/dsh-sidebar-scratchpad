/**
 * dsh-sidebar-scratchpad — Host half.
 *
 * Two small host jobs, both optional to the rest of the plugin:
 *
 *   1. `POST /dsh-scratchpad/state` — the browser half mirrors the active
 *      session's scratchpad (note text + to-do list) here whenever it changes,
 *      so the note also exists outside the page's localStorage. The file lives
 *      under `~/.dsh/dsh-sidebar-scratchpad/sessions/<session>.json`.
 *   2. `read_scratchpad` tool — lets the agent read that note and to-do list
 *      for its current session (e.g. when the user says "看看我草稿纸里写的").
 *
 * The client bundle (`lib/client.js`) is shipped to the web GUI through the
 * `dsh.client` manifest in package.json; the sidebar tab, to-do list, error
 * watcher and task card all live there.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'dsh-scratchpad'

const STATE_DIR = join(homedir(), '.dsh', 'dsh-sidebar-scratchpad', 'sessions')
const ROUTE_PATH = '/dsh-scratchpad/state'
const MAX_BODY_BYTES = 512 * 1024
const MAX_TEXT_CHARS = 200000
const MAX_TODOS = 300
const MAX_TODO_CHARS = 240

function sessionKey(sessionId) {
  const raw = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (raw === '' || raw === '.' || raw === '..') return 'default'
  const key = raw.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100)
  return key === '' ? 'default' : key
}

function stateFile(sessionId) {
  return join(STATE_DIR, sessionKey(sessionId) + '.json')
}

/** Coerce anything the browser (or a caller) sent into the stored to-do shape. */
function normalizeTodos(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (let index = 0; index < value.length && out.length < MAX_TODOS; index++) {
    const item = value[index]
    if (!item || typeof item !== 'object') continue
    let text = String(item.text === undefined || item.text === null ? '' : item.text).replace(/\s+/g, ' ').trim()
    if (text === '') continue
    if (text.length > MAX_TODO_CHARS) text = text.slice(0, MAX_TODO_CHARS)
    let id = typeof item.id === 'string' && item.id.trim() !== '' ? item.id.trim().slice(0, 64) : ''
    if (id === '') id = 'item-' + index
    out.push({ id: id, text: text, done: item.done === true })
  }
  return out
}

function readStored(sessionId) {
  try {
    const parsed = JSON.parse(readFileSync(stateFile(sessionId), 'utf8'))
    return {
      sessionId: typeof parsed.sessionId === 'string' && parsed.sessionId !== '' ? parsed.sessionId : sessionId,
      text: typeof parsed.text === 'string' ? parsed.text : '',
      todos: normalizeTodos(parsed.todos),
      updatedAt: Number(parsed.updatedAt) || 0,
    }
  } catch (error) {
    return { sessionId: sessionId, text: '', todos: [], updatedAt: 0 }
  }
}

function writeStored(sessionId, text, todos, updatedAt) {
  mkdirSync(STATE_DIR, { recursive: true })
  const file = stateFile(sessionId)
  const temporary = file + '.' + process.pid + '.tmp'
  writeFileSync(temporary, JSON.stringify({ sessionId: sessionId, text: text, todos: todos, updatedAt: updatedAt }), 'utf8')
  renameSync(temporary, file)
}

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  response.end(body)
}

function readJsonBody(request, limit) {
  return new Promise(function (resolve, reject) {
    const chunks = []
    let size = 0
    let settled = false
    const fail = function (error) {
      if (settled) return
      settled = true
      reject(error)
    }
    request.on('data', function (chunk) {
      if (settled) return
      size += chunk.length
      if (size > limit) {
        const error = new Error('payload too large')
        error.code = 'TOO_LARGE'
        fail(error)
        return
      }
      chunks.push(chunk)
    })
    request.on('end', function () {
      if (settled) return
      settled = true
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolve(raw.trim() === '' ? {} : JSON.parse(raw))
      } catch (error) {
        const wrapped = new Error('invalid JSON')
        wrapped.code = 'BAD_JSON'
        reject(wrapped)
      }
    })
    request.on('error', fail)
  })
}

async function handleStateRoute(request, response) {
  if (request.method === 'GET') {
    let requested = ''
    try {
      requested = new URL(request.url || ROUTE_PATH, 'http://dsh.local').searchParams.get('sessionId') || ''
    } catch (error) {
      requested = ''
    }
    const state = readStored(requested)
    sendJson(response, 200, { ok: true, state: state })
    return
  }
  if (request.method !== 'POST') {
    response.writeHead(405, { allow: 'GET, POST', 'content-type': 'application/json; charset=utf-8' })
    response.end(JSON.stringify({ ok: false, error: 'method not allowed' }))
    return
  }
  let body
  try {
    body = await readJsonBody(request, MAX_BODY_BYTES)
  } catch (error) {
    const tooLarge = error && error.code === 'TOO_LARGE'
    sendJson(response, tooLarge ? 413 : 400, { ok: false, error: tooLarge ? 'payload too large' : 'invalid JSON' })
    return
  }
  const sessionId = body && typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
  if (sessionId === '') {
    sendJson(response, 400, { ok: false, error: 'sessionId is required' })
    return
  }
  const text = body && typeof body.text === 'string' ? body.text.slice(0, MAX_TEXT_CHARS) : ''
  const todos = normalizeTodos(body ? body.todos : undefined)
  const updatedAt = Number(body && body.updatedAt) || Date.now()
  try {
    writeStored(sessionId, text, todos, updatedAt)
  } catch (error) {
    sendJson(response, 500, { ok: false, error: 'could not save scratchpad state' })
    return
  }
  sendJson(response, 200, { ok: true, updatedAt: updatedAt })
}

function renderScratchpad(_args, value) {
  if (value.empty) {
    return [{ type: 'text', text: 'The user’s scratchpad is empty for this session (no note and no to-dos).' }]
  }
  const lines = []
  lines.push('Scratchpad for session ' + value.sessionId + ':')
  lines.push('')
  lines.push('Note (' + value.text.length + ' chars):')
  lines.push(value.text === '' ? '(empty note)' : value.text)
  lines.push('')
  if (value.todos.length === 0) {
    lines.push('To-dos: none')
  } else {
    lines.push('To-dos (' + value.counts.done + '/' + value.counts.total + ' done):')
    value.todos.forEach(function (todo, index) {
      lines.push((index + 1) + '. [' + (todo.done ? 'x' : ' ') + '] ' + todo.text)
    })
  }
  return [{ type: 'text', text: lines.join('\n') }]
}

const readScratchpadOptions = {
  name: 'read_scratchpad',
  host: 'independent',
  description: [
    'Read the user’s scratchpad for this session — the free-form note and the to-do list in the right-sidebar “草稿纸 / Scratchpad” tab.',
    'Returns the note text and every to-do item with its done state (checked or not).',
    'Use it when the user refers to their scratchpad, note, to-do list, or something they wrote there (e.g. “照我草稿纸里写的做”).',
    'This is the user’s personal note, not the chat composer input box; it is read-only for you.',
  ].join(' '),
  parameters: {
    sessionId: {
      type: 'string',
      description: 'Optional session id to read. Omit it to read the current session’s scratchpad.',
    },
  },
  output: {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sessionId: { type: 'string', required: true },
        empty: { type: 'boolean', required: true },
        text: { type: 'string', required: true },
        todos: {
          type: 'array',
          required: true,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string', required: true },
              text: { type: 'string', required: true },
              done: { type: 'boolean', required: true },
            },
          },
        },
        counts: {
          type: 'object',
          additionalProperties: false,
          required: true,
          properties: {
            total: { type: 'integer', required: true },
            done: { type: 'integer', required: true },
            pending: { type: 'integer', required: true },
          },
        },
      },
    },
    render: renderScratchpad,
  },
  async execute(args, exec) {
    const fromAgent = exec && exec.agent && exec.agent.session && typeof exec.agent.session.id === 'string'
      ? exec.agent.session.id
      : ''
    const wanted = args && typeof args.sessionId === 'string' && args.sessionId.trim() !== ''
      ? args.sessionId.trim()
      : fromAgent
    const sessionId = wanted || 'default'
    const stored = readStored(sessionId)
    const done = stored.todos.filter(function (item) { return item.done }).length
    return {
      sessionId: stored.sessionId || sessionId,
      empty: stored.text === '' && stored.todos.length === 0,
      text: stored.text,
      todos: stored.todos,
      counts: { total: stored.todos.length, done: done, pending: stored.todos.length - done },
    }
  },
}

export function apply(ctx) {
  ctx.inject(['webServer'], function (hostCtx) {
    hostCtx.effect(function () {
      return hostCtx.webServer.register({
        kind: 'exact',
        path: ROUTE_PATH,
        handler: handleStateRoute,
      })
    }, 'dsh-scratchpad: scratchpad state route')
  })

  // The tool registry and the host tool kit are loaded lazily so a host that
  // does not expose them still gets the sidebar note and error watcher.
  ctx.inject(['tools'], function (toolCtx) {
    let disposed = false
    let unregister = null
    toolCtx.effect(function () {
      return function () {
        disposed = true
        if (typeof unregister === 'function') {
          try { unregister() } catch (error) { /* host is already tearing the row down */ }
        }
        unregister = null
      }
    }, 'dsh-scratchpad: read_scratchpad tool')
    import('@deepseek-ai/dsh-tools').then(function (toolsModule) {
      if (disposed) return
      const defineTool = toolsModule && (toolsModule.defineTool || (toolsModule.default && toolsModule.default.defineTool))
      if (typeof defineTool !== 'function') return
      try {
        unregister = toolCtx.tools.register(defineTool(readScratchpadOptions))
      } catch (error) {
        console.warn('[dsh-scratchpad] could not register read_scratchpad:', error && error.message ? error.message : error)
      }
    }, function (error) {
      console.warn('[dsh-scratchpad] read_scratchpad tool unavailable:', error && error.message ? error.message : error)
    })
  })
}

export default { apply }
