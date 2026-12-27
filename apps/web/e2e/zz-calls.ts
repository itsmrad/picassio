import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const client = new Client({ name: "check", version: "1" });
await client.connect(
  new StreamableHTTPClientTransport(new URL("http://localhost:18791/mcp"), {
    requestInit: { headers: { authorization: `Bearer ${process.env.KEY}`, "user-agent": "claude-code/2" } },
  }),
);
console.log((await client.listTools()).tools.map((t) => t.name).join(", "));
const use = async (name: string, input: Record<string, unknown> = {}) => {
  const result = await client.callTool({ name, arguments: input });
  const text = (result.content as { text?: string }[]).map((c) => c.text ?? "").join("\n");
  console.log(`--- ${name}${result.isError ? " FAILED" : ""}\n${text}`);
  return text;
};
const listed = await use("list_projects");
const project = listed.split(" ")[0]!;
const read = await use("read_project", { project });
const revision = Number(read.match(/Revision: (\d+)/)![1]);
const cut = await use("cut", { project, revision, ranges: [{ from: 0, to: 1 }] });
await use("undo", { project, revision: Number(cut.match(/Revision: (\d+)/)![1]) });
await client.close();
