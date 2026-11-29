// stdout carries the MCP protocol, so everything else goes to stderr
export function log(msg: string) {
  process.stderr.write(`[duplexlab] ${msg}\n`);
}
