/** Consume generation events only until a validated terminal result. */
export async function* generationEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<any> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const parse = (line: string) => {
    const event = JSON.parse(line);
    if (event.type === 'fatal') throw new Error(event.error || 'Game generation failed');
    if (event.type === 'result' && (!event.result?.ok || !event.result?.gameId)) {
      throw new Error('Generation returned an invalid result');
    }
    return event;
  };
  try {
    while (true) {
      const {value, done} = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, {stream: true});
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      if (done && buffer.trim()) { lines.push(buffer); buffer = ''; }
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = parse(line);
        yield event;
        if (event.type === 'result') return;
      }
      if (done) throw new Error('Generation connection closed before a result. Reopen the project to inspect saved progress.');
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
