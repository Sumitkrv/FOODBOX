import * as oidc from "openid-client";
import { AppError } from "../utils/app-error.js";

const googleIssuer = "https://accounts.google.com";

function unavailable(cause) {
  return new AppError(503, "GOOGLE_UNAVAILABLE", "Google sign-in is unavailable. Try again, or use your email and password.", undefined, cause);
}

// Authorization code flow with state, nonce, and PKCE. `issuer` and `insecure` exist for the local test provider.
export function createGoogleIdentity(config, { issuer = googleIssuer, insecure = false } = {}) {
  if (!config.google) return undefined;
  const { clientId, clientSecret, callbackUrl } = config.google;
  let provider;

  async function client() {
    provider ??= oidc.discovery(new URL(issuer), clientId, clientSecret, undefined, {
      // The library trusts TLS for tokens it fetches itself. This also checks Google's signature.
      execute: [oidc.enableNonRepudiationChecks, ...(insecure ? [oidc.allowInsecureRequests] : [])],
      timeout: 8,
    });
    try {
      return await provider;
    } catch (error) {
      provider = undefined;
      throw unavailable(error);
    }
  }

  return {
    async begin() {
      const connection = await client();
      const checks = { state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier() };
      const url = oidc.buildAuthorizationUrl(connection, {
        redirect_uri: callbackUrl, scope: "openid email profile", state: checks.state, nonce: checks.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(checks.verifier), code_challenge_method: "S256", prompt: "select_account",
      });
      return { url: url.href, checks };
    },
    // `query` is the query string Google sent. The address itself always comes from the settings.
    async complete(query, { state, nonce, verifier }) {
      const connection = await client();
      const address = new URL(callbackUrl);
      address.search = query;
      let claims;
      try {
        const tokens = await oidc.authorizationCodeGrant(connection, address, { expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier, idTokenExpected: true });
        claims = tokens.claims();
      } catch (error) {
        if (error.cause?.code === "ECONNREFUSED" || error.name === "TimeoutError") throw unavailable(error);
        throw new AppError(401, "GOOGLE_REJECTED", "Google sign-in could not be confirmed. Try again.", undefined, error);
      }
      if (![true, "true"].includes(claims.email_verified) || !claims.email) {
        throw new AppError(403, "GOOGLE_EMAIL_UNVERIFIED", "Google has not verified this account's email address.");
      }
      // Only these fields leave this function. The access token is dropped here, because nothing needs it.
      return { subject: claims.sub, email: claims.email.toLowerCase(), name: claims.name, picture: claims.picture };
    },
  };
}
