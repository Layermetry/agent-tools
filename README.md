# Layermetry agent tools

These tools let an AI coding assistant, such as Claude Code, Codex or Cursor, add the
Layermetry image editor or video editor to an app.

The assistant connects to the Layermetry MCP server at
**`https://mcp.layermetry.com/mcp`**. MCP (Model Context Protocol) is the standard way
for an assistant to call tools that another program provides. The server answers with
setup steps and code for the app's framework, taken from the current Layermetry docs,
and with the TypeScript types of the published SDK packages. The assistant then makes
the changes in the app. Editing and rendering belong to the SDK that the app embeds.

Layermetry runs and updates the server. You install nothing and update nothing.

## What you need

- **An internet connection.** The server is on the internet, like the assistant itself.
- **No account, login or key for the server.** It serves public documentation.
- **A Layermetry licence key for the editor** that you add to your app:
  https://app.layermetry.com/licenses. Without a key the editor shows "License
  Validation Failed", which still proves that it is on the page.

## What the server receives, and what it does not

When the assistant uses a tool, it sends the server only that tool call: the tool's
name and its arguments. The arguments are short values such as a framework name
(`nextjs`), an editor (`video`), a feature name (`theming`), a search phrase, a docs
page path or a type name.

The server never receives your code, your files, your prompts or the conversation. It
has no way to read your project. Its answers are documentation text and type
declarations. Everything that changes your project happens in your assistant, on your
computer.

The server's own log records, for each request, the MCP method, the tool name, the
HTTP status and how long the answer took. It does not record the tool arguments, the
answers or your IP address. Google Cloud, which runs the server, keeps its own access
log of requests. Privacy policy: https://layermetry.com/legal/privacy

## Connect your assistant

Choose one of these. The plugin and the direct connection give the same tools.

### Claude Code: plugin

```bash
claude plugin marketplace add layermetry/agent-tools
claude plugin install media-editor@layermetry
```

Inside a Claude Code session, the same two steps are
`/plugin marketplace add layermetry/agent-tools` and `/plugin install media-editor@layermetry`.

Check it: `claude mcp list` shows
`plugin:media-editor:layermetry: https://mcp.layermetry.com/mcp (HTTP) - ✔ Connected`.

### Claude Code: direct connection

```bash
claude mcp add --transport http layermetry https://mcp.layermetry.com/mcp
```

Add `--scope user` to use it in every project. To give a whole team the server, commit
this `.mcp.json` file at the root of the project. Claude Code asks each person once to
approve it.

```json
{
  "mcpServers": {
    "layermetry": {
      "type": "http",
      "url": "https://mcp.layermetry.com/mcp"
    }
  }
}
```

### Codex: plugin

```bash
codex plugin marketplace add layermetry/agent-tools
codex plugin add media-editor@layermetry
```

### Codex: direct connection

```bash
codex mcp add layermetry --url https://mcp.layermetry.com/mcp
```

This writes the following to `~/.codex/config.toml`. You can also write it by hand:

```toml
[mcp_servers.layermetry]
url = "https://mcp.layermetry.com/mcp"
```

`codex mcp list` shows the entry. Inside a Codex session, `/mcp` shows the six tools.

The `Auth` column of `codex mcp list` says `Unsupported`. That is expected: the server needs
no login, so there is nothing to sign in to. It does not mean that the connection failed.

### Cursor

Add the server to `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (one
project):

```json
{
  "mcpServers": {
    "layermetry": {
      "url": "https://mcp.layermetry.com/mcp"
    }
  }
}
```

The repository also contains a Cursor plugin (`plugins/media-editor/.cursor-plugin/`)
and a Cursor marketplace file (`.cursor-plugin/marketplace.json`), for a team admin who
imports this repository as a plugin marketplace.

### Claude Desktop and claude.ai

Add a custom connector: **Settings → Connectors → Add custom connector**, with the
name `Layermetry` and the URL `https://mcp.layermetry.com/mcp`. Leave the OAuth fields
empty: the server needs no login. Custom connectors are available on Claude's paid
plans. In a Team or Enterprise organisation, an owner may have to add it first.

## What the server offers

### Tools

| Tool | What it returns |
| --- | --- |
| `list_options` | The frameworks for each editor, the packages, the add-ons, the starter apps and the features, each with its docs link. |
| `get_setup_guide(framework, editor, package?)` | The main tool. For one framework and one editor (`image`, `video` or `both`): the package and install command (by default `@layermetry/media-editor`, with both editors; `package` chooses `@layermetry/video-editor` or `@layermetry/image-editor`, or keeps the package the app already has), the starter command if one exists, the licence-key step, the mount code, container sizing, server-rendering rules, cleanup, optional AI endpoint wiring, the known mistakes and the docs links. |
| `get_feature_guide(feature, editor, framework?, package?)` | One feature for one editor (`image` or `video`): theming, custom actions, AI endpoint, asset storage, templates, export, captions, headless mode, the agent tool API, localisation, print export, and a few more. Uses framework examples where the docs provide them. |
| `search_docs(query, editor?)` | The docs sections that best match the words, each with the `read_doc` call that returns it. |
| `read_doc(path, section?, full?, offset?)` | One docs page, or one section of it, as Markdown. A long page returns its list of sections. `full: true` returns the exact text in parts of up to 40,000 characters, and each part names the `offset` of the next one. |
| `get_types(name, package?)` | The declaration of a public type or function from the published SDK type files. |

Supported frameworks: `react-19`, `react-18`, `nextjs`, `vue`, `svelte`, `javascript`,
`angular`, `electron`, `rails`, `laravel`, `blazor`. Angular uses the web component
examples in the JavaScript integration guides.

### Prompts

| Prompt | What it does |
| --- | --- |
| `add-editor(framework?, editor?)` | Starts the whole integration in one step. |
| `add-feature(feature, editor?)` | Adds one feature to an app that already has the editor. `editor` is `image` or `video`. For an app with both editors, leave it empty: the prompt then asks the assistant to call `get_feature_guide` once for each editor. |

In Claude Code a prompt is a slash command. Its full name depends on how the server
was added: `/mcp__layermetry__add-editor` after `claude mcp add … layermetry …`, and
`/mcp__plugin_media-editor_layermetry__add-editor` through the plugin. Typing
`/add-editor` finds either.

## Where the answers come from

- **Docs:** the live docs at `https://layermetry.com/docs`. The server reads one page at
  `/docs/md/<path>.md`, the page list at `/docs/llms.txt`, and every page at once at
  `/docs/llms-full.txt` for search. It keeps what it read in memory for 15 minutes. It
  keeps no copy of the docs anywhere else. If the docs site cannot be reached, a tool
  says so plainly and asks the assistant to try again in a minute.
- **Types:** the published type files of `@layermetry/media-editor`, `image-editor`,
  `video-editor`, `print-export` and `localisation`, at their npm `latest` version on
  the day the server was last deployed. `list_options` shows the versions.

## Protocol versions

The server speaks both the newest MCP revision, `2026-07-28` (clients start with
`server/discover`), and the previous one, `2025-11-25` (clients start with
`initialize`). It keeps no sessions, so every request can go to any of its containers.

## This repository

| Folder | What it is |
| --- | --- |
| `packages/mcp` | The server's source code. It is not published to npm. |
| `deploy/` | The Docker image and the Cloud Run deploy script for `mcp.layermetry.com`. See `deploy/README.md`. |
| `plugins/media-editor/` | The plugin, with manifests for Claude Code, Codex and Cursor. |
| `.claude-plugin/`, `.agents/plugins/`, `.cursor-plugin/` | The marketplace files that list the plugin for Claude Code, Codex and Cursor. |

## Development

Use Node.js 22.12 or later.

```bash
npm install
npm test               # builds, then runs the tests
npm run test:refresh   # downloads the docs and the SDK types again, then runs the tests
npm run typecheck
```

The first `npm test` downloads three files into folders that git ignores: the docs page
list and full text (`packages/mcp/.test-docs/`) and the SDK type files
(`packages/mcp/generated/`). The tests serve them through a stand-in for the docs site,
so they never wait on the network while they run.

Run the server on your own computer:

```bash
cd packages/mcp
npm run types                     # downloads the SDK type files once
node dist/bin.js --http 8787      # http://localhost:8787/mcp, with the same rate limit,
                                  # size limit and host checks as the hosted service
claude mcp add --transport http layermetry-local http://localhost:8787/mcp
```

`node dist/bin.js` without `--http` serves MCP over stdio, for local MCP clients during
development. The environment variable `LAYERMETRY_DOCS_BASE_URL` points the server at
another copy of the docs site, for example a staging site. The settings of the hosted
service are listed in `deploy/README.md`.

Build the image as it runs in production:

```bash
docker build -f deploy/Dockerfile -t layermetry-mcp .
docker run --rm -p 8080:8080 layermetry-mcp     # http://localhost:8080/mcp
```

## Licence

MIT. See `LICENSE`.
