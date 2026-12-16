/** Files no agent may change and no remote request may name as a starting point. */
export const PROTECTED = /(^|\/)(\.env[^/]*|secrets\.json|[^/]*\.(pem|key|ytvault)|client_secret[^/]*|\.git(\/|$)|documentary-data[^/]*(\/|$))/i;
