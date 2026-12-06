# Changelog

One line per change, and the issue number when one exists.

## 0.1.0

### Added

- The profile: `@box/pi` under Strands Box, the host's credential surfaces closed through
  `[filesystem] deny`, and pi's provider, model and tool settings carried past the pack's filter.
- A keychain secret source, so provider keys stay on the host and the box holds a placeholder.
- The keychain override is `PI_BOX_KEYCHAIN`; the old name is refused rather than ignored.
- A one-command install that needs no checkout, and a `bootstrap` check kind that runs both installers
  into a throwaway home.
- A `read_file` grant for node's OpenSSL configuration, without which a session exits before its first request.
- The host MCP import, on by default in the pack but off without a profile line, so your `mcp.json` servers reach the box.
- A loopback permit for ports 3100-3199, so a local MCP server can be reached from the box.
- Thinking levels above `off`, and the real context windows, by stating them per model in the projection.
- A six-kind check suite: `static`, `render`, `bootstrap`, `host`, `exec` and `runner`, each stating
  what it needs and why a skip is a skip.
