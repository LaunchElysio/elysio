export async function walletRequest<T>(body?: object): Promise<T> {
  const response = await fetch("/api/wallet", {
    method: body ? "POST" : "GET",
    cache: "no-store",
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok)
    throw Error(data.error || "Could not reach your wallet profile.");
  return data;
}
