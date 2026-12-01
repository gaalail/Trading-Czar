export async function parseJsonResponse<T>(res: Response, endpointLabel = 'API'): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();

  if (
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<HTML')
  ) {
    throw new Error(
      `${endpointLabel} returned HTML instead of JSON (HTTP ${res.status}). Ensure the backend server is running or use Simulated mode.`
    );
  }

  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`${endpointLabel} failed with HTTP ${res.status}.`);
    }
    return {} as T;
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(`${endpointLabel} returned invalid JSON (HTTP ${res.status}).`);
  }
}
