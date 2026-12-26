# n8n-nodes-apier: Norwegian company status, signing rules and register changes in n8n

[![CI](https://github.com/apier-no/n8n-nodes-apier/actions/workflows/ci.yml/badge.svg)](https://github.com/apier-no/n8n-nodes-apier/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

n8n-nodes-apier is a community node for [n8n](https://n8n.io) that looks up Norwegian companies by organisation number and starts workflows when the official registers change. A workflow can check that a company is active, read the register's coded signing rules for it (for example daglig leder alone, or two board members jointly) and list its upcoming filing deadlines.

The data comes through the API of [Apier](https://www.apier.no), which reads Brønnøysundregistrene (Brreg), the Norwegian company registers, and returns the source and date with every answer. Onboarding and supplier checks are typical uses. The nodes are also described on [apier.no](https://www.apier.no/use-cases/n8n).

## Try it in 30 seconds (no key)

The public sandbox answers for the test company `999999999` without a key or an account:

```bash
curl -s https://www.apier.no/api/v1/sandbox/public/company/999999999/authority
```

Response from 2026-11-25, trimmed (other fields omitted):

```json
{
  "success": true,
  "data": {
    "org_number": "999999999",
    "name": "Apier Public Sandbox AS",
    "entity_type": "AS",
    "classification": "sole",
    "summary": "Én rolle kan signere alene for selskapet.",
    "combinations": [
      {
        "kombinasjons_id": "SANDBOX-KOMB-DAGL-ALENE",
        "description": "Daglig leder signerer alene.",
        "role_codes": ["DAGL"]
      }
    ],
    "signaturrett_holders": [{ "role": "DAGL", "name": "Ola Nordmann" }],
    "prokura_holders": [],
    "source": "brreg.fullmakt",
    "rule_set": "no.brreg.signatur.v1"
  },
  "_meta": { "is_sandbox": true, "source": "apier.no" }
}
```

In n8n you can make the same call with the built-in **HTTP Request** node: method `GET`, that URL, no authentication. Sandbox data is fictional. The public sandbox allows 100 requests per hour per IP address.

The Apier nodes in this package call production and need an API key. They do not call the sandbox.

## How it fits together

```mermaid
flowchart LR
    A["n8n workflow or AI agent"] --> B["Apier (MCP or REST)"]
    B --> C["Brreg register data with coded signing rules, plus a signed receipt"]
    C --> D["Offline check against Apier's public JWKS"]
```

The nodes in this package return the register data. Signed receipts come from the REST API; see the [Apier docs](https://www.apier.no/docs).

## Nodes

**Apier**

| Resource | Operation | API call |
|---|---|---|
| Company | Get Status: `pass`, `fail` or `unknown`, with the signals behind the answer | `GET /api/v1/company/{org}/verify` |
| Company | Get Authority: the coded signing rules and prokura, as the Brønnøysund Registers hold them | `GET /api/v1/company/{org}/authority` |
| Company | Get Summary: obligations and upcoming deadlines | `GET /api/v1/company/{org}/summary` |
| Change | Get Many: detected register changes, newest first | `GET /api/v1/changes` |

Get Status puts its answer in `verification_status`:

- `pass`: the company is active and has a signing authority registered.
- `fail`: the company is not active. `fail_reason` says why, for example `bankrupt` or `struck_off`.
- `unknown`: the status could not be determined, or the company is active and no signing authority is visible in the open register data. Treat `unknown` as a question to follow up, never as a no.

Every company answer keeps Apier's `_meta` block (rulebook version, data freshness, source), so a later step can show where the answer came from.

**Apier Trigger** polls `GET /api/v1/changes` and starts the workflow for each new change from one source, optionally for one organisation or one entity type (for example `annual_accounts` for new annual accounts filings). When it is first turned on it starts from that moment and does not replay older changes. Each poll re-reads the last five minutes, so a change that is saved late is still delivered, and a change it has already delivered is not delivered again. A poll reads at most 5,000 changes; if more than that can arrive between two polls, filter by organisation or entity type.

Without an organisation number, changes to board members, signing rules and prokura are withheld by the API. Set an organisation number to receive them.

Sources: Brønnøysund Registers, Norges Bank, NAV Aa-registeret and Skatteetaten. Altinn and DigDir sources are not offered: their data is not licensed for commercial reuse.

## Install

The package is on npm from version 0.1.0. On a self-hosted n8n, an owner or admin installs it from the community nodes screen:

1. Go to **Settings > Community nodes** and select **Install**.
2. Enter `n8n-nodes-apier` as the npm package name.
3. Tick the box that says you understand the risks of installing community code, and select **Install**.

n8n describes this screen under [GUI installation](https://docs.n8n.io/integrations/community-nodes/installation-and-management/gui-installation).

### Build from source

With Node.js 24:

```bash
git clone https://github.com/apier-no/n8n-nodes-apier.git
cd n8n-nodes-apier
npm ci
npm run build
npm pack
```

Then run `npm i <path to the .tgz file>` in the `~/.n8n/nodes` directory of your n8n instance and restart n8n. n8n describes this directory under [manual installation](https://docs.n8n.io/integrations/community-nodes/installation-and-management/manual-installation).

## Credentials

Create an API key at <https://www.apier.no/sign-up> and add it as an **Apier API** credential. The key is sent in the `Authorization: Bearer` header only. Get Status, Get Authority and Get Summary need the `read:brreg` scope. Change history and the Apier Trigger need `read:changes`. The default `read:*` key covers both.

Calls made with a key are charged per call; see the [pricing page](https://www.apier.no/pricing).

## Example workflow: re-read signing authority when the register changes

1. Add an **Apier Trigger** node. Set **Source** to `brreg` and **Organisation Number** to the company you want to watch.
2. Add an **Apier** node after it. Set **Resource** to `Company`, **Operation** to `Get Authority`, and **Organisation Number** to the same number.
3. Add the node that should receive the result, for example **Send Email** or **Slack**. The Apier node's output item holds the fields of the API's `data` object, with `_meta` beside them.

When Brreg registers a change for that company, the trigger starts the workflow, the Apier node reads the current signing rules, and the last node passes them on.

To try the Apier node on its own, connect a **Manual Trigger** to it and run the workflow once.

## When not to use Apier

- Apier returns the register's own coding of signing rules, uninterpreted. It gives no yes or no on whether a person may sign for a given action. Your workflow applies the rules.
- It is not AML, PEP or sanctions screening.
- It is not legal advice.
- Sandbox data is fictional. A sandbox answer says nothing about a real company.

## Development

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

`npm run dev` starts a local n8n with the nodes loaded. It needs Docker or Podman.

## Links

- Apier: https://www.apier.no
- Apier in n8n: https://www.apier.no/use-cases/n8n
- Docs: https://www.apier.no/docs
- MCP docs: https://www.apier.no/docs/mcp
- Pricing: https://www.apier.no/pricing
- Examples in curl, TypeScript, Python and Go: https://github.com/apier-no/apier-quickstart

## License

MIT. See [LICENSE](./LICENSE).
