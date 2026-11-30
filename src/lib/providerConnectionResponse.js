export function toProviderConnectionResponse(connection) {
  const { apiKey, accessToken, refreshToken, idToken, providerSpecificData, ...safe } = connection;
  if (!providerSpecificData) return safe;
  const { sessionToken, connectionProxyEnabled, connectionProxyUrl, connectionNoProxy, proxyPoolId, proxyPoolIds, proxyRotationStrategy, ...publicData } = providerSpecificData;
  return { ...safe, providerSpecificData: publicData };
}
