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
