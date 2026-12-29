import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ownerEntry, type Runtime } from "./ownerMcp";

// Launch only our bundled server, never a command read from a client's config.
export async function testOwnerMcp(runtime:Runtime) {
  const client = new Client({name:"codepal-settings",version:"1"});
  const entry = ownerEntry(runtime,"",false);
  const transport = new StdioClientTransport({...entry,env:{...entry.env,HOME:runtime.home},stderr:"ignore"});
  try {
    await client.connect(transport,{timeout:5000});
    const {tools} = await client.listTools(undefined,{timeout:5000});
    return ["codepal_compare","codepal_decisions","codepal_evidence","codepal_handoff","codepal_preflight"]
      .every(name=>tools.some(t=>t.name===name && t.annotations?.readOnlyHint));
  } catch { return false; }
  finally { await client.close().catch(()=>{}); }
}
