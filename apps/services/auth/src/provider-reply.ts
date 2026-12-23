import { AuthFault } from './fault.js';

export async function boundedReply(response: Response, limit: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!response.ok || !reader) {
    await reader?.cancel();
    throw new AuthFault('AUTH_UNAVAILABLE');
  }
  const decoder = new TextDecoder();
  let length = 0;
  let reply = '';
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    length += chunk.value.length;
    if (length > limit) {
      await reader.cancel();
      throw new AuthFault('AUTH_UNAVAILABLE');
    }
    reply += decoder.decode(chunk.value, { stream: true });
  }
  return reply + decoder.decode();
}
