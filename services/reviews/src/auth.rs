//! Checks the login tokens the users service signs. The signature, the issuer
//! and the expiry are checked here with the shared secret. This service never
//! calls users to check a token.

use axum::http::HeaderMap;
use axum::http::header::AUTHORIZATION;
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode};
use serde::Deserialize;

const ISSUER: &str = "octobazaar-users";

#[derive(Debug, Clone, PartialEq)]
pub struct User {
    pub id: String,
    pub email: String,
    pub name: String,
    pub role: String,
    pub email_verified: bool,
}

impl User {
    pub fn is_admin(&self) -> bool {
        self.role == "admin"
    }
}

#[derive(Debug, PartialEq)]
pub enum AuthError {
    NoToken,
    BadToken,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Claims {
    sub: String,
    #[serde(default)]
    email: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    role: String,
    #[serde(default)]
    email_verified: bool,
}

pub struct Verifier {
    key: DecodingKey,
    validation: Validation,
}

impl Verifier {
    pub fn new(secret: &str) -> Result<Self, String> {
        let key = DecodingKey::from_secret(secret.as_bytes())
            .map_err(|err| format!("JWT_SECRET: {err}"))?;

        // HS256 only, so a token signed another way, or not signed, is refused.
        let mut validation = Validation::new(Algorithm::HS256);
        validation.set_issuer(&[ISSUER]);
        validation.set_required_spec_claims(&["exp", "iss", "sub"]);
        validation.validate_aud = false;
        // An expired token is refused at once, the same as in the other services.
        validation.leeway = 0;

        Ok(Verifier { key, validation })
    }

    /// Reads `Authorization: Bearer <token>` and checks it.
    pub fn user_from(&self, headers: &HeaderMap) -> Result<User, AuthError> {
        let header = headers
            .get(AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .unwrap_or("");
        let token = header.strip_prefix("Bearer ").map(str::trim).unwrap_or("");
        if token.is_empty() {
            return Err(AuthError::NoToken);
        }
        self.check(token)
    }

    pub fn check(&self, token: &str) -> Result<User, AuthError> {
        let data = decode::<Claims>(token, &self.key, &self.validation)
            .map_err(|_| AuthError::BadToken)?;
        let claims = data.claims;
        if claims.sub.is_empty() {
            return Err(AuthError::BadToken);
        }
        Ok(User {
            id: claims.sub,
            email: claims.email,
            name: claims.name,
            role: claims.role,
            email_verified: claims.email_verified,
        })
    }
}

#[cfg(test)]
pub mod test_tokens {
    //! Signs tokens the way the users service does, for the tests.
    use jsonwebtoken::{EncodingKey, Header, encode};
    use serde_json::{Value, json};

    pub const SECRET: &str = "test-secret-that-is-at-least-32-characters";

    pub fn now() -> i64 {
        chrono::Utc::now().timestamp()
    }

    pub fn claims(user_id: &str, role: &str, verified: bool) -> Value {
        json!({
            "sub": user_id,
            "email": format!("user{user_id}@example.com"),
            "name": "Demo Customer",
            "role": role,
            "emailVerified": verified,
            "iss": "octobazaar-users",
            "iat": now(),
            "exp": now() + 3600,
        })
    }

    pub fn sign_with(claims: &Value, secret: &str, header: Header) -> String {
        encode(
            &header,
            claims,
            &EncodingKey::from_secret(secret.as_bytes()).unwrap(),
        )
        .unwrap()
    }

    pub fn sign(claims: &Value) -> String {
        sign_with(claims, SECRET, Header::default())
    }

    pub fn customer(user_id: &str) -> String {
        sign(&claims(user_id, "customer", true))
    }

    pub fn unverified(user_id: &str) -> String {
        sign(&claims(user_id, "customer", false))
    }

    pub fn admin() -> String {
        sign(&claims("1", "admin", true))
    }
}

#[cfg(test)]
mod tests {
    use super::test_tokens::*;
    use super::*;
    use axum::http::HeaderValue;
    use jsonwebtoken::Header;

    fn verifier() -> Verifier {
        Verifier::new(SECRET).unwrap()
    }

    fn headers(value: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(AUTHORIZATION, HeaderValue::from_str(value).unwrap());
        headers
    }

    #[test]
    fn reads_the_user_from_a_good_token() {
        let user = verifier()
            .user_from(&headers(&format!("Bearer {}", customer("7"))))
            .unwrap();
        assert_eq!(user.id, "7");
        assert_eq!(user.email, "user7@example.com");
        assert_eq!(user.name, "Demo Customer");
        assert!(user.email_verified);
        assert!(!user.is_admin());
    }

    #[test]
    fn a_missing_header_or_wrong_scheme_is_no_token() {
        assert_eq!(
            verifier().user_from(&HeaderMap::new()),
            Err(AuthError::NoToken)
        );
        assert_eq!(
            verifier().user_from(&headers("Basic abc")),
            Err(AuthError::NoToken)
        );
        assert_eq!(
            verifier().user_from(&headers("Bearer ")),
            Err(AuthError::NoToken)
        );
    }

    #[test]
    fn refuses_a_token_signed_with_another_secret() {
        let token = sign_with(
            &claims("7", "customer", true),
            "another-secret-that-is-also-32-characters",
            Header::default(),
        );
        assert_eq!(verifier().check(&token), Err(AuthError::BadToken));
    }

    #[test]
    fn refuses_an_expired_token() {
        let mut expired = claims("7", "customer", true);
        expired["exp"] = (now() - 5).into();
        assert_eq!(verifier().check(&sign(&expired)), Err(AuthError::BadToken));
    }

    #[test]
    fn refuses_a_token_without_expiry_or_from_another_issuer() {
        let mut no_expiry = claims("7", "customer", true);
        no_expiry.as_object_mut().unwrap().remove("exp");
        assert_eq!(
            verifier().check(&sign(&no_expiry)),
            Err(AuthError::BadToken)
        );

        let mut other_issuer = claims("7", "customer", true);
        other_issuer["iss"] = "someone-else".into();
        assert_eq!(
            verifier().check(&sign(&other_issuer)),
            Err(AuthError::BadToken)
        );
    }

    #[test]
    fn refuses_another_algorithm_and_garbage() {
        let token = sign_with(
            &claims("7", "customer", true),
            SECRET,
            Header::new(Algorithm::HS512),
        );
        assert_eq!(verifier().check(&token), Err(AuthError::BadToken));
        assert_eq!(verifier().check("not.a.token"), Err(AuthError::BadToken));
    }

    #[test]
    fn a_token_without_the_email_flag_counts_as_unverified() {
        let mut old = claims("7", "customer", true);
        old.as_object_mut().unwrap().remove("emailVerified");
        assert!(!verifier().check(&sign(&old)).unwrap().email_verified);
        assert!(verifier().check(&admin()).unwrap().is_admin());
    }
}
