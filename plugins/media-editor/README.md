# Layermetry media editor plugin

This plugin connects your AI coding assistant to the hosted Layermetry MCP server at
`https://mcp.layermetry.com/mcp`. With it, you can ask "add the Layermetry video editor
to this app", and the assistant gets the exact steps and code for your framework from
the current Layermetry docs.

The same folder works as a plugin for Claude Code, Codex and Cursor:

| File | Read by |
| --- | --- |
| `.claude-plugin/plugin.json` and `.mcp.json` | Claude Code |
| `.codex-plugin/plugin.json` and `.mcp.json` | Codex |
| `.cursor-plugin/plugin.json` and `mcp.json` | Cursor |

All three point to the same address. The plugin installs nothing on your computer and
starts no program. Your assistant talks to our server over HTTPS.

## Install

Claude Code:

```bash
claude plugin marketplace add layermetry/agent-tools
claude plugin install media-editor@layermetry
```

Codex:

```bash
codex plugin marketplace add layermetry/agent-tools
codex plugin add media-editor@layermetry
```

See the [repository README](../../README.md) for Cursor, for connecting without the
plugin, and for what the server sends and receives.

## What you need

- An internet connection. The server is on the internet, and so is the assistant.
- No account, login or key for the server. The Layermetry editor that you add to your
  app needs its own licence key: https://app.layermetry.com/licenses

## Use

- Ask in plain words: "Add the Layermetry image editor to my Next.js app."
- Or use the server's prompt `add-editor`. In Claude Code, type `/add-editor`.

Privacy policy: https://layermetry.com/legal/privacy
