# opencode-provider-status

OpenCode plugin that checks availability and quota of all AI providers.

## Features

- **Response time metrics** — tracks and displays roundtrip latency for each available provider
- **CLI table output** — renders formatted table showing status, quota, response times, and notes
- **Copilot quota** — remaining percentage and plan info
- **Ollama** — local daemon health and available models
- **OpenRouter** — API reachability and model count
- **Antigravity** — auth plugin registration status
- **OpenAI, Groq & Mistral** — connectivity and response timing

## Installation

```bash
# Via npm (once published)
npm install -g opencode-provider-status

# Or from source
git clone https://github.com/ziuus/opencode-provider-status.git
cd opencode-provider-status
npm install && npm run build
```

Then add to `~/.config/opencode/opencode.json`:
```json
"plugin": [
  "...",
  "opencode-provider-status"
]
```

## Usage

In any OpenCode session, call the `check_providers` tool:

```
Check what AI providers are available right now.
```

The plugin returns JSON (or a rendered table when specifying `format: "table"`) with provider availability, responseTime in milliseconds, quota percentages, and error info.


## Requirements

- Node.js >= 20
- OpenCode >= 1.2.0

## License

MIT
