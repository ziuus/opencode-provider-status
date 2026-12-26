# opencode-provider-status

OpenCode plugin for reporting availability, quota and probe timing from the
user-installed provider-status helper. It does not independently contact AI
providers, verify billing, promise free access, or measure model inference speed.

## Features

- Reports only finite nonnegative latency values explicitly supplied by the
  helper. Unknown timings remain unknown; total helper duration is separate.
- Lists the lowest *reported probe latency*, not the fastest inference model.
- Reports valid helper-provided quota numbers; unknown quota is not advertised
  as available/free. Conflicting or malformed availability is shown as unknown.
- JSON or a formatted status table. Arbitrary helper diagnostics and malformed
  stdout/stderr are never forwarded as provider data.

## Prerequisite and install

The plugin expects the user's trusted executable at
`~/bin/provider-status` supporting exactly `--json`. This repository does not
bundle or install that helper. Review what it probes before using it; it may
contact remote providers or use credentials, and its costs are not verified.

```bash
git clone https://github.com/ziuus/opencode-provider-status.git
cd opencode-provider-status
npm ci
npm pack
```

The local archive automatically builds the package. Install or use the scoped
package `@ziuus/opencode-provider-status` from an authorized release or reviewed
local archive. Nothing is published by npm pack.

In OpenCode's plugin configuration, the package name (if installed/available) is:

```json
{
  "plugin": ["@ziuus/opencode-provider-status"]
}
```

## Usage

The `check_providers` tool does not launch the helper by default. Only when the
user explicitly authorizes its checks, call it with:

```json
{"probe": true, "format": "table"}
```

Use `format: "json"` for structured data. The legacy `force` argument is not
supported by the documented helper contract and will not run the helper.
A helper-reported available model or positive quota is not proof of free access
or billing eligibility. The helper is invoked by literal path, without a shell.

## Requirements and tests

- Node.js >= 20 runtime; Node.js 22+ for TypeScript tests
- OpenCode >= 1.2.0 and a separately authorized local helper

```sh
npm ci
npm test
npm run typecheck
```

Tests use only synthetic local helper executables, no real provider, user
credentials or OpenCode configuration.

## License

MIT
