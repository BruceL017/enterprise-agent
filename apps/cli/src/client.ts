export class ApiClient {
  constructor(private readonly baseUrl = process.env.AGENT_API_BASE_URL ?? "http://localhost:3001") {}

  async get<T>(path: string): Promise<T> {
    return this.request<T>(path);
  }

  async post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, {
      method: "POST",
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const headers: Record<string, string> = {};
    if (init?.body) headers["content-type"] = "application/json";
    if (process.env.AGENT_API_TOKEN) headers.authorization = `Bearer ${process.env.AGENT_API_TOKEN}`;
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers
    });
    const text = await response.text();
    const body = text ? JSON.parse(text) : {};
    if (!response.ok) {
      throw new Error(`${response.status} ${path}: ${text}`);
    }
    return body as T;
  }
}

export function print(value: unknown) {
  console.log(JSON.stringify(value, null, 2));
}
