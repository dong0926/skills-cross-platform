# Skills Cross Platform MCP Server

A standard MCP server implementation using TypeScript.

## Features

- Implements Model Context Protocol (MCP)
- Stdio transport support
- Example tool: `add` (adds two numbers)

## Installation

```bash
pnpm install
```

## Build

```bash
pnpm run build
```

## Running

```bash
pnpm start
```

## Development

```bash
pnpm run dev
```

## Configuration (for MCP Clients)

Add this server to your MCP client configuration (e.g., Claude Desktop config):

```json
{
  "mcpServers": {
    "skills": {
      "command": "node",
      "args": ["/path/to/skills-cross-platform/dist/index.js"]
    }
  }
}
```
