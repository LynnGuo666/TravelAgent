// Single-response MCP POSTs may return plain JSON or a finite SSE stream.
export function parseMcpResponse(text, id) {
  const body = text.trim();
  if (!body) return null;
  if (!/^data:/m.test(body)) return JSON.parse(body);
  for (const event of body.split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/).filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart()).join('\n');
    if (!data || data === '[DONE]') continue;
    const message = JSON.parse(data);
    if (message.id === id && ('result' in message || 'error' in message)) return message;
  }
  throw new Error('MCP SSE 未返回匹配请求的响应');
}
