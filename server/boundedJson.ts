// Bound decoded response bytes before buffering/parsing; cancel rejected streams.
export function discardResponse(response: Response): void {
  void response.body?.cancel().catch(() => {});
}

export async function boundedJson(response: Response, maxBytes: number, signal?: AbortSignal): Promise<unknown> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw Error('Limite risposta non valido.');
  const body = response.body;
  if (!body) throw Error('Risposta senza corpo.');
  const reader = body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  let bytes = new Uint8Array(Math.min(maxBytes, 16_384));
  let size = 0;
  try {
    signal?.addEventListener('abort', cancel, {once: true});
    signal?.throwIfAborted();
    for (;;) {
      const {done, value} = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      if (value.byteLength > maxBytes - size) throw Error('Risposta troppo grande.');
      const nextSize = size + value.byteLength;
      if (nextSize > bytes.length) {
        const grown = new Uint8Array(Math.min(maxBytes, Math.max(nextSize, bytes.length * 2)));
        grown.set(bytes);
        bytes = grown;
      }
      bytes.set(value, size);
      size = nextSize;
    }
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(0, size)));
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}
