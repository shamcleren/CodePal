export const mcpClients = ["codex","claude","cursor"] as const;
export type McpClient = typeof mcpClients[number];
export type OwnerMcpRequest = {
  client: McpClient;
  action: "status" | "connect" | "disconnect" | "copy";
  project: string;
  notes: boolean;
};
export type OwnerMcpState = {
  status: "ready" | "connected" | "conflict" | "unavailable";
  file: string;
  project?: string;
  notes?: boolean;
  snippet?: string;
};
