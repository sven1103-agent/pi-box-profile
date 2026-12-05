# Changelog

One line per change, and the issue number when one exists.

## 0.1.0

### Added

- The profile: `@box/pi` under Strands Box, the host's credential surfaces closed through
  `[filesystem] deny`, and pi's provider, model and tool settings carried past the pack's filter.
- A keychain secret source, so provider keys stay on the host and the box holds a placeholder.
- The keychain override is `PI_BOX_KEYCHAIN`; the old name is refused rather than ignored.
- A five-kind check suite: `static`, `render`, `host`, `exec` and `runner`, each stating what it
  needs and why a skip is a skip.
