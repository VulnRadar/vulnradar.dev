package test.example.auth;

import com.auth0.jwt.JWT;
import com.auth0.jwt.JWTVerifier;
import com.auth0.jwt.algorithms.Algorithm;
import com.auth0.jwt.interfaces.DecodedJWT;

public final class TokenFilter {
  private final KeyStore keys;

  TokenFilter(KeyStore keys) {
    this.keys = keys;
  }

  public String subject(String token) {
    // The key id picks the key; the claims are read after the check below.
    String kid = JWT.decode(token).getKeyId();
    Algorithm algorithm = Algorithm.RSA256(keys.publicKey(kid), null);
    JWTVerifier verifier = JWT.require(algorithm).withIssuer("example.test").build();
    DecodedJWT verified = verifier.verify(token);
    return verified.getSubject();
  }
}
