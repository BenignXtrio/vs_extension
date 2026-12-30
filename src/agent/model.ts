import { MAX_MODEL_RESPONSE_BYTES, MODEL_TIMEOUT_MS } from '../shared'
import { redact } from '../security/detect/secrets'

export interface ModelRequest {
  url: string
  token: string
  prompt: string
  signal: AbortSignal
  reasoningEffort?: 'low'
}

export async function askModel(request: ModelRequest): Promise<string> {
  const redactedPrompt = redact(request.prompt)
  const controller = new AbortController()
  const abort = () => controller.abort()
  request.signal.addEventListener('abort', abort, { once: true })
  const timeout = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS)
  try {
    const response = await fetch(request.url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${request.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt: redactedPrompt,
        ...(request.reasoningEffort ? { reasoning_effort: request.reasoningEffort } : {}),
      }),
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`Searcheek Code request failed (HTTP ${response.status}).`)
    const result = await response.json() as unknown
    if (typeof result !== 'object' || result === null || !('text' in result) || typeof (result as { text?: unknown }).text !== 'string') {
      throw new Error('Searcheek Code API returned an invalid response.')
    }
    const text = (result as { text: string }).text
    if (Buffer.byteLength(text, 'utf8') > MAX_MODEL_RESPONSE_BYTES) {
      throw new Error(`The model response exceeded the ${MAX_MODEL_RESPONSE_BYTES} byte limit.`)
    }
    return text
  } catch (error) {
    if (request.signal.aborted) throw new Error('Request stopped.')
    if (controller.signal.aborted) throw new Error(`Searcheek Code request timed out after ${MODEL_TIMEOUT_MS / 1000} seconds.`)
    throw error
  } finally {
    clearTimeout(timeout)
    request.signal.removeEventListener('abort', abort)
  }
}
