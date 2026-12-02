# Quick start

Run `pnpm install --frozen-lockfile` from the project directory. Run `pnpm dev`. Set a strong `INITIAL_PASSWORD` for remote admin sign-in.

1. Open `http://localhost:20127/admin` and sign in.
2. Add your endpoint under **Providers**, then add its API key and models.
3. Under **Customers**, create a customer API key and configure the customer's access.
4. Set the client base URL to `http://localhost:20127/v1` and authenticate with the customer key.

Request `GET /v1/models` to see the model IDs available to that key. Customers can check tokens and usage at the base URL.
