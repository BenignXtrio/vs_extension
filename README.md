# Searcheek for VS Code

Search and read published public Searcheek use cases from VS Code agent chat. Sign in with your Searcheek account when prompted.

The extension connects to `https://searcheek.com/api/mcp` by default. To use another deployment, set **Searcheek: Server URL** in VS Code settings.

The server uses Supabase Auth OAuth and exposes only published use cases. It does not provide access to private account data.

## Searcheek Code

Open **Searcheek Code** in the secondary side bar to request workspace changes from the local development API. The extension first asks which workspace files are relevant, then proposes complete file contents for review. Open every file's diff before applying; changes are not written until you select **Apply**. **Reject** discards a proposal, and **Undo** restores the previous contents or removes newly created files, unless a file has changed since it was applied.

Searcheek Code requires a trusted workspace. It excludes `.git`, `node_modules`, `dist`, `.next`, and `.env*` files from its workspace file list, and rejects unsafe paths and oversized model requests or responses. It sends prompts and selected workspace file contents to the configured local API.

## Security limit

The Searcheek Code agent security layer is **not a sandbox**. It cannot restrict the network, CPU or memory of a process it starts, or stop repository code (scripts, tests, builds) from doing harm once approved. Pattern-based command and secret detection is incomplete. Real process isolation requires a container or virtual machine.

## Local Searcheek Code API testing

The local API route is available only when `NODE_ENV=development` and `CODE_TEST_TOKEN` contains at least 32 characters. In your untracked `.env.local`, configure `OPENAI_API_KEY` and `CODE_TEST_TOKEN` (use a unique random token); `CODE_OPENAI_MODEL` is optional and defaults to `gpt-6.2-sol`. Never commit these values. The default **Searcheek: Code API URL** is `http://localhost:3001/api/code`, matching this repository's `npm run dev` port. The extension asks for the test token on first use and stores it in VS Code secret storage.

The extension rejects non-local URLs, and the route returns 404 outside development or when its test token is not configured.

## Supabase OAuth setup

Configure and test this with a local or test Supabase project, never production:

1. Use asymmetric JWT signing keys (ES256 or RS256).
2. Apply the application schema, then `../../migrations/2026_12_25_searcheek_mcp.sql`.
3. Set the `mcp_access_token_config.resource_url` value to that deployment's MCP URL.
4. Enable `public.mcp_access_token_hook` as the Custom Access Token hook and confirm the OAuth token audience is that MCP URL.
5. Review the generated restrictive Data API policies and confirm no other OAuth clients need a different audience.

VS Code can use Client ID Metadata Documents when the authorization server advertises support; otherwise the server needs Dynamic Client Registration (DCR) or a pre-registered client. Supabase DCR is optional and is not enabled by this repository. Get explicit approval before enabling DCR in a Supabase project.

After server setup, build the extension with `npm run vscode:prepublish` and package it with `npx vsce package`.
