# Compatible providers

Add an upstream from **Providers** in the admin dashboard. Choose OpenAI Compatible or Anthropic Compatible and enter the provider base URL and a prefix.
For an OpenAI-compatible upstream, choose Chat Completions or Responses to match the endpoint. Add an API key on the provider detail page, then add or import the models you want to route.

Clients can select a model using its published ID, such as `my-provider/my-model`. Use the customer API key and your router's `/v1` base URL. An API key restricted to particular providers sees only models it can use.

