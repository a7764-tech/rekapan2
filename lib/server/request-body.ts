export type JsonBodyResult =
  | { ok: true; value: unknown }
  | { ok: false; status: 400 | 413; message: string };

export const MAX_AUTH_REQUEST_BYTES = 16 * 1024;
export const MAX_TRANSACTION_REQUEST_BYTES = 16 * 1024;

export async function readJsonBody(request: Request, maxBytes: number): Promise<JsonBodyResult> {
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, status: 413, message: "Ukuran request melebihi batas yang diizinkan." };
  }

  const reader = request.body?.getReader();
  if (!reader) return { ok: false, status: 400, message: "Body request kosong atau tidak valid." };
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      return { ok: false, status: 413, message: "Ukuran request melebihi batas yang diizinkan." };
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { ok: false, status: 400, message: "Format JSON tidak valid." };
  }
}

export async function readJsonObject<T extends object>(
  request: Request,
  maxBytes: number
): Promise<{ ok: true; value: T } | { ok: false; status: 400 | 413; message: string }> {
  const result = await readJsonBody(request, maxBytes);
  if (!result.ok) return result;
  if (!result.value || typeof result.value !== "object" || Array.isArray(result.value)) {
    return { ok: false, status: 400, message: "Format permintaan tidak valid." };
  }
  return { ok: true, value: result.value as T };
}
