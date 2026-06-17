# Tavily Search Extension

Provides the `tavily_search` pi tool for high-quality web search.

## Secret configuration

Do **not** commit API keys.

Preferred:

```bash
export TAVILY_API_KEY='tvly-...'
```

Alternative local config:

```bash
mkdir -p ~/.config/tavily
cat > ~/.config/tavily/config.json <<'JSON'
{
  "api_key": "tvly-..."
}
JSON
chmod 600 ~/.config/tavily/config.json
```

## Quota guidance

Tavily free quota is limited. When using the tool:

- Use it only when fresh/high-quality web search is needed.
- Merge related questions into one concise query whenever possible.
- Keep `max_results` small; default is 5.
- Use `search_depth: "basic"` by default.
- Use multiple `queries` only when one query cannot cover the intent.

## Tool

- `tavily_search`
  - `query`: preferred single query
  - `queries`: optional list, max 3, each may consume quota
  - `max_results`: default 5, max 10
  - `search_depth`: `basic` default, `advanced` only when needed
  - `topic`: `general`, `news`, or `finance`

## Command

- `/tavily-status` checks if the key is configured without displaying it.
