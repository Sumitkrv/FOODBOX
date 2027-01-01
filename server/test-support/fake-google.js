// A local stand-in for Google that follows the same protocol. It checks the client, code, redirect
// address, and PKCE verifier, and signs real identity tokens with its own key.
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

export const googleClient = { clientId: "test-client.apps.example.test", clientSecret: "test-client-secret" };

export async function startFakeGoogle({ port = 0 } = {}) {
  const trusted = await generateKeyPair("RS256");
  const stranger = await generateKeyPair("RS256");
  const jwk = { ...await exportJWK(trusted.publicKey), kid: "test-key", alg: "RS256", use: "sig" };
  const codes = new Map();
  let identity = {};
  let tamper = {};
  let issuer;

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, issuer);
    const json = (status, body) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname === "/.well-known/openid-configuration") {
      return json(200, {
        issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`,
        response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"],
        code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
      });
    }
    if (url.pathname === "/jwks") return json(200, { keys: [jwk] });
    if (url.pathname === "/authorize") {
      const request = Object.fromEntries(url.searchParams);
      if (request.client_id !== googleClient.clientId || request.response_type !== "code" || request.code_challenge_method !== "S256" || !request.nonce || !request.state) {
        return json(400, { error: "invalid_request" });
      }
      const code = randomUUID();
      codes.set(code, request);
      const back = new URL(request.redirect_uri);
      if (tamper.deny) back.searchParams.set("error", "access_denied"); else back.searchParams.set("code", code);
      back.searchParams.set("state", request.state);
      return res.writeHead(302, { Location: back.href }).end();
    }
    if (url.pathname === "/token") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const form = Object.fromEntries(new URLSearchParams(body));
      const basic = Buffer.from((req.headers.authorization ?? "").replace("Basic ", ""), "base64").toString().split(":").map(decodeURIComponent);
      const [id, secret] = req.headers.authorization ? basic : [form.client_id, form.client_secret];
      const request = codes.get(form.code);
      codes.delete(form.code);
      if (id !== googleClient.clientId || secret !== googleClient.clientSecret) return json(401, { error: "invalid_client" });
      if (!request || request.redirect_uri !== form.redirect_uri ||
        createHash("sha256").update(form.code_verifier ?? "").digest("base64url") !== request.code_challenge) return json(400, { error: "invalid_grant" });
      const claims = { iss: issuer, aud: googleClient.clientId, nonce: request.nonce, email_verified: true, ...identity, ...tamper.claims };
      const idToken = await new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "test-key" }).setIssuedAt()
        .setExpirationTime(tamper.expired ? "-10m" : "5m").sign(tamper.wrongKey ? stranger.privateKey : trusted.privateKey);
      return json(200, { access_token: randomUUID(), token_type: "Bearer", expires_in: 300, id_token: idToken });
    }
    json(404, { error: "not_found" });
  }).listen(port, "127.0.0.1");
  await once(server, "listening");
  issuer = `http://127.0.0.1:${server.address().port}`;
  return {
    issuer,
    use(person, changes = {}) { identity = person; tamper = changes; },
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}
