export const mcpClients = ["codex","claude","cursor","antigravity"] as const;
export type McpClient = typeof mcpClients[number];
export type OwnerMcpRequest = {
  client: McpClient;
  action: "status" | "connect" | "disconnect" | "copy";
  project: string; // Empty for new, all-project connections. Old bindings stay scoped.
  notes: boolean;
};
export type OwnerMcpState = {
  status: "ready" | "connected" | "conflict" | "unavailable" | "inherited";
  file: string;
  project?: string;
  notes?: boolean;
  snippet?: string;
  problem?: boolean;
  defaultProject?: string;
};
export type OrcaBot = { id:string; name:string; agent:string };
export type OrcaMcpRequest = {action:"list"} | {
  action:"status"|"connect"|"disconnect"|"preference";
  defaultProject?: string;
  botId:string;
  notes:boolean;
};
export type OrcaMcpResponse = {bots:OrcaBot[]} | OwnerMcpState;
