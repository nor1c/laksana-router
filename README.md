# Laksana Router

Laksana Router is a stripped-down, revamped fork of [VansRouter](https://github.com/Vanszs/VansRouter) for teams running a self-hosted AI gateway for customers. It gives clients a shared OpenAI-compatible endpoint while operators manage upstream providers, routing, customer access, and usage from one dashboard.

## What changed in this fork

- **Smaller dashboard and API surface.** The dashboard focuses on providers, model combos, customer keys, and usage. This fork removes the bundled CLI setup screens, OIDC settings, and media generation routes.
- **Revamped customer management.** Create and rotate API keys, configure limited or unlimited token packs, and set an expiration per pack. Requests draw from eligible packs in registration order. Banning a customer pauses access and freezes the remaining validity of their packs.
- **Simpler model fallback.** Combine models from multiple providers under one name and try them in order. When a combo shares a public model name with a direct route, the catalog shows it once and the router tries the combo before falling back to the direct route.
- **Routing and usage optimizations.** Provider lookups and usage aggregation reduce repeated work in request handling and reporting. The usage dashboard shows customer and provider activity, request latency, time to first token, and cached input token share.

## Run from source

Use Node.js 22.5.0 or newer and pnpm.

```bash
git clone https://github.com/nor1c/laksana-router.git
cd laksana-router
pnpm install --frozen-lockfile
pnpm dev
```

The base URL opens the customer portal. To enable admin sign-in, generate a private URL secret:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set the result as `ADMIN_LOGIN_SECRET` in the server environment, then restart the router and open `http://localhost:20127/admin/<ADMIN_LOGIN_SECRET>`. Set a strong `INITIAL_PASSWORD` before starting a new installation. Keep the admin URL private, including in access logs. Add a custom OpenAI-compatible or Anthropic-compatible endpoint under **Providers**, then create a customer API key under **Customers**.

Set your client's base URL to `http://localhost:20127/v1` and use the customer key as its bearer token. List available model IDs with:

```bash
curl http://localhost:20127/v1/models -H "Authorization: Bearer YOUR_CUSTOMER_API_KEY"
```

Core routes include `/v1/chat/completions`, `/v1/responses`, `/v1/messages`, and `/v1/embeddings`. Model availability depends on your provider configuration and the customer's access.

For a production build, run `pnpm build` followed by `pnpm start`. The production start script uses port 20128. Set `DATA_DIR` to a persistent directory for SQLite and runtime state. See [.env.example](.env.example) for configuration and [agent.md](agent.md) for deployment details.

## License

[MIT](LICENSE). Laksana Router builds on work by the [VansRouter contributors](https://github.com/Vanszs/VansRouter).
