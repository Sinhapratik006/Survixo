/**
 * Read a streamed chat reply (OpenAI-style server-sent events).
 * `onText` gets the whole reply so far each time more of it arrives.
 * Never throws: if the connection drops, `error` is set and `content` holds
 * whatever was received before that.
 */
export async function readChatStream(body, onText) {
  const out = { content: '', finishReason: null, usage: null, meta: null, error: null };
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let done = false;

  const handle = (line) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (data === '[DONE]') {
      done = true;
      return;
    }
    let event;
    try {
      event = JSON.parse(data);
    } catch {
      return;
    }
    if (event.error) out.error = event.error;
    if (event.usage) out.usage = event.usage;
    // `nexovra` is the field's old name, sent by servers not yet updated.
    const meta = event.apitradex ?? event.nexovra;
    if (meta) out.meta = meta;
    const choice = event.choices?.[0];
    if (choice?.finish_reason) out.finishReason = choice.finish_reason;
    if (choice?.delta?.content) out.content += choice.delta.content;
  };

  try {
    while (!done) {
      const chunk = await reader.read();
      buffer += chunk.done ? decoder.decode() + '\n' : decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      const before = out.content.length;
      lines.forEach(handle);
      if (out.content.length > before) onText?.(out.content);
      if (chunk.done) break;
    }
  } catch {
    /* connection dropped: reported below */
  }
  if (!done && !out.error) out.error = { code: 'stream_interrupted', message: 'The connection was lost before the reply finished.' };
  return out;
}
