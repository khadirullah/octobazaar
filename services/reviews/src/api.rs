//! The HTTP side: routes, login checks, health, metrics and a log line per request.
//!
//! Public:    GET  /api/reviews/products/{productId}   reviews of one product, with the summary
//!            GET  /api/reviews/summary?ids=...         average and count for several products
//! Customer:  GET  /api/reviews/me/reviews              my reviews
//!            GET  /api/reviews/me/reviewable           products I received and have not reviewed
//!            POST /api/reviews/me/reviews              write one
//!            PUT, DELETE /api/reviews/me/reviews/{id}  change or delete my own
//! Staff:     GET  /api/reviews/admin/reviews           every review, with filters
//!            POST /api/reviews/admin/reviews/{id}/hide and /unhide

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::body::Bytes;
use axum::extract::rejection::BytesRejection;
use axum::extract::{DefaultBodyLimit, MatchedPath, Path, Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use chrono::{DateTime, SubsecRound, Utc};
use serde::Serialize;
use serde_json::json;

use crate::auth::{AuthError, User, Verifier};
use crate::metrics::Metrics;
use crate::rating::{self, Summary};
use crate::review::{self, AdminReview, Moderation, OwnReview, Paging, PublicReview, Status};
use crate::store::{AdminFilter, NewReview, ReviewablePurchase, Store, StoreError};

/// The largest request body accepted. A review is at most a few kilobytes.
const BODY_LIMIT: usize = 16 * 1024;

pub struct App<S> {
    pub store: Arc<S>,
    pub verifier: Arc<Verifier>,
    pub metrics: Arc<Metrics>,
}

impl<S> Clone for App<S> {
    fn clone(&self) -> Self {
        App {
            store: self.store.clone(),
            verifier: self.verifier.clone(),
            metrics: self.metrics.clone(),
        }
    }
}

pub fn router<S: Store>(app: App<S>) -> Router {
    let metrics = app.metrics.clone();
    Router::new()
        .route("/health/live", get(live))
        .route("/health/ready", get(ready::<S>))
        .route("/metrics", get(metrics_text::<S>))
        .route(
            "/api/reviews/products/{product_id}",
            get(product_reviews::<S>),
        )
        .route("/api/reviews/summary", get(summaries::<S>))
        .route(
            "/api/reviews/me/reviews",
            get(my_reviews::<S>).post(create_review::<S>),
        )
        .route(
            "/api/reviews/me/reviews/{id}",
            put(edit_review::<S>).delete(delete_review::<S>),
        )
        .route("/api/reviews/me/reviewable", get(reviewable::<S>))
        .route("/api/reviews/admin/reviews", get(admin_reviews::<S>))
        .route("/api/reviews/admin/reviews/{id}/hide", post(hide::<S>))
        .route("/api/reviews/admin/reviews/{id}/unhide", post(unhide::<S>))
        .method_not_allowed_fallback(method_not_allowed)
        // Runs for every matched route, so each request is counted under its route pattern.
        .route_layer(middleware::from_fn_with_state(metrics.clone(), track))
        .fallback(not_found::<S>)
        .layer(DefaultBodyLimit::max(BODY_LIMIT))
        .with_state(app)
}

// ---------- Errors ----------

/// Every error goes out as {"error": "..."}, with a fitting status code.
#[derive(Debug)]
pub struct ApiError {
    status: StatusCode,
    message: String,
}

impl ApiError {
    fn new(status: StatusCode, message: impl Into<String>) -> Self {
        ApiError {
            status,
            message: message.into(),
        }
    }

    fn bad_request(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, message)
    }

    fn not_found(message: &str) -> Self {
        Self::new(StatusCode::NOT_FOUND, message)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.status, Json(json!({ "error": self.message }))).into_response()
    }
}

impl From<StoreError> for ApiError {
    fn from(err: StoreError) -> Self {
        match err {
            StoreError::AlreadyReviewed => ApiError::new(
                StatusCode::CONFLICT,
                "You already reviewed this product. Edit your review instead",
            ),
            StoreError::Database(message) => {
                tracing::error!(error = %message, "request failed");
                ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Something went wrong")
            }
        }
    }
}

type ApiResult<T> = Result<T, ApiError>;

// ---------- Metrics and the request log ----------

async fn track(State(metrics): State<Arc<Metrics>>, request: Request, next: Next) -> Response {
    let started = Instant::now();
    let method = request.method().clone();
    let path = request.uri().path().to_string();
    let route = request
        .extensions()
        .get::<MatchedPath>()
        .map(|matched| matched.as_str().to_string())
        .unwrap_or_else(|| "unmatched".to_string());

    let response = next.run(request).await;
    record(&metrics, &method, &path, &route, response.status(), started);
    response
}

fn record(
    metrics: &Metrics,
    method: &Method,
    path: &str,
    route: &str,
    status: StatusCode,
    started: Instant,
) {
    let elapsed = started.elapsed();
    metrics
        .requests
        .with_label_values(&[method.as_str(), route, status.as_str()])
        .inc();
    metrics
        .duration
        .with_label_values(&[method.as_str(), route])
        .observe(elapsed.as_secs_f64());
    if !path.starts_with("/health") && path != "/metrics" {
        tracing::info!(
            method = method.as_str(),
            path,
            status = status.as_u16(),
            durationMs = elapsed.as_millis() as u64,
            "request"
        );
    }
}

async fn not_found<S: Store>(
    State(app): State<App<S>>,
    method: Method,
    request: Request,
) -> Response {
    let started = Instant::now();
    let response = ApiError::not_found("Not found").into_response();
    record(
        &app.metrics,
        &method,
        request.uri().path(),
        "unmatched",
        response.status(),
        started,
    );
    response
}

async fn method_not_allowed() -> ApiError {
    ApiError::new(StatusCode::METHOD_NOT_ALLOWED, "Method not allowed")
}

// ---------- Health and metrics ----------

async fn live() -> Json<serde_json::Value> {
    Json(json!({ "status": "ok" }))
}

async fn ready<S: Store>(State(app): State<App<S>>) -> Response {
    let answer = tokio::time::timeout(Duration::from_secs(2), app.store.ping()).await;
    match answer {
        Ok(Ok(())) => Json(json!({ "status": "ok", "postgres": "ok" })).into_response(),
        Ok(Err(err)) => not_ready(err.to_string()),
        Err(_) => not_ready("no answer within 2 seconds".to_string()),
    }
}

fn not_ready(problem: String) -> Response {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(json!({ "status": "not ready", "postgres": problem })),
    )
        .into_response()
}

async fn metrics_text<S: Store>(State(app): State<App<S>>) -> Response {
    let mut response = app.metrics.render().into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/plain; version=0.0.4; charset=utf-8"),
    );
    response
}

// ---------- Login checks ----------

fn logged_in<S>(app: &App<S>, headers: &HeaderMap) -> ApiResult<User> {
    app.verifier.user_from(headers).map_err(|problem| {
        let message = match problem {
            AuthError::NoToken => "Log in first",
            AuthError::BadToken => "Your login has expired or is not valid, log in again",
        };
        ApiError::new(StatusCode::UNAUTHORIZED, message)
    })
}

/// Writing needs a verified email, the same rule as checkout.
fn verified<S>(app: &App<S>, headers: &HeaderMap) -> ApiResult<User> {
    let user = logged_in(app, headers)?;
    if !user.email_verified {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "Verify your email before writing a review",
        ));
    }
    Ok(user)
}

fn admin<S>(app: &App<S>, headers: &HeaderMap) -> ApiResult<User> {
    let user = logged_in(app, headers)?;
    if !user.is_admin() {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Admins only"));
    }
    Ok(user)
}

// ---------- Small helpers ----------

/// Times are stored to the millisecond, so what the API returns matches what a later read returns.
fn now() -> DateTime<Utc> {
    Utc::now().trunc_subsecs(3)
}

fn review_id(text: &str) -> ApiResult<i64> {
    text.parse::<i64>()
        .ok()
        .filter(|id| *id > 0)
        .ok_or_else(|| ApiError::not_found("Review not found"))
}

fn body_bytes(body: Result<Bytes, BytesRejection>) -> ApiResult<Bytes> {
    body.map_err(|_| ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "Body is too large"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Page<T> {
    items: Vec<T>,
    page: i64,
    page_size: i64,
    total: i64,
    total_pages: i64,
}

impl<T> Page<T> {
    fn new(items: Vec<T>, paging: Paging, total: i64) -> Self {
        Page {
            items,
            page: paging.page,
            page_size: paging.page_size,
            total,
            total_pages: paging.total_pages(total),
        }
    }
}

fn query_value<'a>(query: &'a HashMap<String, String>, name: &str) -> Option<&'a str> {
    query
        .get(name)
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
}

// ---------- Public ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProductReviews {
    product_id: String,
    summary: Summary,
    #[serde(flatten)]
    page: Page<PublicReview>,
}

async fn product_reviews<S: Store>(
    State(app): State<App<S>>,
    Path(product_id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Json<ProductReviews>> {
    review::check_product_id(&product_id).map_err(|message| ApiError::not_found(&message))?;
    let paging = Paging::from_query(
        query_value(&query, "page"),
        query_value(&query, "pageSize"),
        10,
        50,
    );

    let counts = app
        .store
        .rating_counts(std::slice::from_ref(&product_id))
        .await?;
    let summary = rating::summarize(counts.into_iter().map(|(_, stars, count)| (stars, count)));
    let (reviews, total) = app.store.product_reviews(&product_id, paging).await?;

    Ok(Json(ProductReviews {
        product_id,
        summary,
        page: Page::new(
            reviews.iter().map(PublicReview::from).collect(),
            paging,
            total,
        ),
    }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ShortSummary {
    product_id: String,
    average: Option<f64>,
    count: i64,
}

/// Average and count for each product asked for, in the order asked, so product
/// cards can show stars with one call per page.
async fn summaries<S: Store>(
    State(app): State<App<S>>,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Json<serde_json::Value>> {
    let ids = review::product_ids(query_value(&query, "ids").unwrap_or(""))
        .map_err(ApiError::bad_request)?;
    let counts = app.store.rating_counts(&ids).await?;

    let items: Vec<ShortSummary> = ids
        .into_iter()
        .map(|product_id| {
            let summary = rating::summarize(
                counts
                    .iter()
                    .filter(|(id, _, _)| *id == product_id)
                    .map(|(_, stars, count)| (*stars, *count)),
            );
            ShortSummary {
                product_id,
                average: summary.average,
                count: summary.count,
            }
        })
        .collect();
    Ok(Json(json!({ "items": items })))
}

// ---------- Customers ----------

async fn my_reviews<S: Store>(
    State(app): State<App<S>>,
    headers: HeaderMap,
) -> ApiResult<Json<serde_json::Value>> {
    let user = logged_in(&app, &headers)?;
    let reviews = app.store.reviews_by_user(&user.id).await?;
    let items: Vec<OwnReview> = reviews.iter().map(OwnReview::from).collect();
    Ok(Json(json!({ "items": items })))
}

async fn reviewable<S: Store>(
    State(app): State<App<S>>,
    headers: HeaderMap,
) -> ApiResult<Json<serde_json::Value>> {
    let user = logged_in(&app, &headers)?;
    let purchases = app.store.reviewable(&user.id).await?;
    let items: Vec<ReviewablePurchase> = purchases.iter().map(ReviewablePurchase::from).collect();
    Ok(Json(json!({ "items": items })))
}

async fn create_review<S: Store>(
    State(app): State<App<S>>,
    headers: HeaderMap,
    body: Result<Bytes, BytesRejection>,
) -> ApiResult<(StatusCode, Json<OwnReview>)> {
    let user = verified(&app, &headers)?;
    let body = body_bytes(body)?;

    let product_id = serde_json::from_slice::<serde_json::Value>(&body)
        .ok()
        .and_then(|value| {
            value
                .get("productId")
                .and_then(|id| id.as_str())
                .map(str::to_string)
        })
        .unwrap_or_default();
    if review::check_product_id(&product_id).is_err() {
        return Err(ApiError::bad_request(
            "productId must be a product id, such as MOB-1001",
        ));
    }
    let input = review::review_input(&body).map_err(ApiError::bad_request)?;

    let Some(purchase) = app.store.latest_purchase(&user.id, &product_id).await? else {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "You can review a product once it has been delivered to you",
        ));
    };

    let review = app
        .store
        .create_review(NewReview {
            user_id: user.id.clone(),
            author_name: user.name.clone(),
            author_email: user.email.clone(),
            purchase,
            input,
            now: now(),
        })
        .await?;
    app.metrics.written.with_label_values(&["created"]).inc();
    tracing::info!(reviewId = review.id, productId = %review.product_id, rating = review.rating, "review created");
    Ok((StatusCode::CREATED, Json(OwnReview::from(&review))))
}

async fn edit_review<S: Store>(
    State(app): State<App<S>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    body: Result<Bytes, BytesRejection>,
) -> ApiResult<Json<OwnReview>> {
    let user = verified(&app, &headers)?;
    let id = review_id(&id)?;
    let input = review::review_input(&body_bytes(body)?).map_err(ApiError::bad_request)?;

    // Another customer's review answers 404, the same as one that does not exist.
    let review = app
        .store
        .update_review(id, &user.id, input, now())
        .await?
        .ok_or_else(|| ApiError::not_found("Review not found"))?;
    app.metrics.written.with_label_values(&["edited"]).inc();
    tracing::info!(
        reviewId = review.id,
        rating = review.rating,
        "review edited"
    );
    Ok(Json(OwnReview::from(&review)))
}

async fn delete_review<S: Store>(
    State(app): State<App<S>>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    let user = logged_in(&app, &headers)?;
    let id = review_id(&id)?;
    if !app.store.delete_review(id, &user.id).await? {
        return Err(ApiError::not_found("Review not found"));
    }
    app.metrics.written.with_label_values(&["deleted"]).inc();
    tracing::info!(reviewId = id, "review deleted");
    Ok(StatusCode::NO_CONTENT)
}

// ---------- Staff ----------

async fn admin_reviews<S: Store>(
    State(app): State<App<S>>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Json<Page<AdminReview>>> {
    admin(&app, &headers)?;

    let status = match query_value(&query, "status") {
        None => None,
        Some(text) => Some(
            Status::parse(text)
                .ok_or_else(|| ApiError::bad_request("status must be VISIBLE or HIDDEN"))?,
        ),
    };
    let rating = match query_value(&query, "rating") {
        None => None,
        Some(text) => Some(
            text.parse::<i16>()
                .ok()
                .filter(|stars| (1..=5).contains(stars))
                .ok_or_else(|| {
                    ApiError::bad_request("rating must be a whole number from 1 to 5")
                })?,
        ),
    };
    let product_id = query_value(&query, "productId").map(str::to_string);
    if let Some(id) = &product_id {
        review::check_product_id(id).map_err(|_| {
            ApiError::bad_request("productId must be a product id, such as MOB-1001")
        })?;
    }
    let paging = Paging::from_query(
        query_value(&query, "page"),
        query_value(&query, "pageSize"),
        20,
        100,
    );

    let (reviews, total) = app
        .store
        .admin_reviews(
            AdminFilter {
                status,
                rating,
                product_id,
            },
            paging,
        )
        .await?;
    Ok(Json(Page::new(
        reviews.iter().map(AdminReview::from).collect(),
        paging,
        total,
    )))
}

async fn hide<S: Store>(
    State(app): State<App<S>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    body: Result<Bytes, BytesRejection>,
) -> ApiResult<Json<AdminReview>> {
    let staff = admin(&app, &headers)?;
    let id = review_id(&id)?;
    let reason = review::hide_reason(&body_bytes(body)?).map_err(ApiError::bad_request)?;
    moderate(&app, id, Moderation::Hide, Some(reason), Some(staff.email)).await
}

async fn unhide<S: Store>(
    State(app): State<App<S>>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<AdminReview>> {
    admin(&app, &headers)?;
    let id = review_id(&id)?;
    moderate(&app, id, Moderation::Unhide, None, None).await
}

async fn moderate<S: Store>(
    app: &App<S>,
    id: i64,
    action: Moderation,
    reason: Option<String>,
    by: Option<String>,
) -> ApiResult<Json<AdminReview>> {
    let current = app
        .store
        .find_review(id)
        .await?
        .ok_or_else(|| ApiError::not_found("Review not found"))?;
    let from = current.status();
    let to = review::next_status(from, action)
        .map_err(|message| ApiError::new(StatusCode::CONFLICT, message))?;

    let Some(updated) = app
        .store
        .set_status(id, from, to, reason, by, now())
        .await?
    else {
        // Someone else changed it between the read and the write.
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "This review just changed. Reload and try again",
        ));
    };
    let label = if to == Status::Hidden {
        "hidden"
    } else {
        "unhidden"
    };
    app.metrics.moderated.with_label_values(&[label]).inc();
    tracing::info!(reviewId = id, action = label, "review moderated");
    Ok(Json(AdminReview::from(&updated)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::test_tokens::{self, SECRET};
    use crate::store::fake::FakeStore;
    use axum::body::Body;
    use serde_json::Value;
    use tower::ServiceExt;

    struct TestApp {
        store: Arc<FakeStore>,
        router: Router,
    }

    fn test_app(store: FakeStore) -> TestApp {
        let store = Arc::new(store);
        let app = App {
            store: store.clone(),
            verifier: Arc::new(Verifier::new(SECRET).unwrap()),
            metrics: Arc::new(Metrics::new()),
        };
        TestApp {
            store,
            router: router(app),
        }
    }

    impl TestApp {
        async fn call(
            &self,
            method: &str,
            path: &str,
            token: Option<&str>,
            body: Option<Value>,
        ) -> (StatusCode, Value) {
            let mut request = Request::builder().method(method).uri(path);
            if let Some(token) = token {
                request = request.header("Authorization", format!("Bearer {token}"));
            }
            let body = match body {
                Some(value) => {
                    request = request.header("Content-Type", "application/json");
                    Body::from(value.to_string())
                }
                None => Body::empty(),
            };
            let response = self
                .router
                .clone()
                .oneshot(request.body(body).unwrap())
                .await
                .unwrap();
            let status = response.status();
            let bytes = axum::body::to_bytes(response.into_body(), 1 << 20)
                .await
                .unwrap();
            let value = if bytes.is_empty() {
                Value::Null
            } else {
                serde_json::from_slice(&bytes)
                    .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into()))
            };
            (status, value)
        }

        async fn write(&self, token: &str, product_id: &str, rating: i64) -> (StatusCode, Value) {
            let body = json!({"productId": product_id, "rating": rating, "title": "Very good", "text": "Works well every day"});
            self.call("POST", "/api/reviews/me/reviews", Some(token), Some(body))
                .await
        }
    }

    #[tokio::test]
    async fn unknown_paths_and_methods_answer_in_json() {
        let app = test_app(FakeStore::default());
        let (status, body) = app.call("GET", "/api/reviews/nope", None, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body["error"], "Not found");

        let (status, body) = app.call("DELETE", "/api/reviews/summary", None, None).await;
        assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(body["error"], "Method not allowed");
    }

    #[tokio::test]
    async fn health_checks_follow_the_database() {
        let app = test_app(FakeStore::default());
        assert_eq!(
            app.call("GET", "/health/live", None, None).await,
            (StatusCode::OK, json!({"status": "ok"}))
        );
        assert_eq!(
            app.call("GET", "/health/ready", None, None).await.0,
            StatusCode::OK
        );

        *app.store.down.lock().unwrap() = true;
        let (status, body) = app.call("GET", "/health/ready", None, None).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(body["status"], "not ready");
        // Live stays up, so Kubernetes does not restart the pod while the database is down.
        assert_eq!(
            app.call("GET", "/health/live", None, None).await.0,
            StatusCode::OK
        );
    }

    #[tokio::test]
    async fn a_customer_who_received_the_product_can_review_it_once() {
        let app = test_app(FakeStore::with_purchase("7", "MOB-1001", 42));
        let token = test_tokens::customer("7");

        let (status, body) = app.write(&token, "MOB-1001", 5).await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["productId"], "MOB-1001");
        assert_eq!(body["orderId"], "42");
        assert_eq!(body["status"], "VISIBLE");
        assert_eq!(body["verifiedPurchase"], true);

        let (status, body) = app.write(&token, "MOB-1001", 4).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(
            body["error"],
            "You already reviewed this product. Edit your review instead"
        );
    }

    const LOGIN_NOT_VALID: &str = "Your login has expired or is not valid, log in again";

    #[tokio::test]
    async fn no_token_and_a_refused_token_get_different_401_texts() {
        let app = test_app(FakeStore::default());
        let (status, body) = app.call("GET", "/api/reviews/me/reviews", None, None).await;
        assert_eq!(
            (status, body["error"].as_str()),
            (StatusCode::UNAUTHORIZED, Some("Log in first"))
        );

        let mut expired = test_tokens::claims("7", "customer", true);
        expired["exp"] = (test_tokens::now() - 60).into();
        let refused = [
            test_tokens::sign_with(
                &test_tokens::claims("7", "customer", true),
                "another-secret-that-is-also-32-characters",
                jsonwebtoken::Header::default(),
            ),
            test_tokens::sign(&expired),
            "not.a.token".to_string(),
        ];
        for token in refused {
            let (status, body) = app
                .call("GET", "/api/reviews/me/reviews", Some(&token), None)
                .await;
            assert_eq!(
                (status, body["error"].as_str()),
                (StatusCode::UNAUTHORIZED, Some(LOGIN_NOT_VALID)),
                "{token}"
            );
        }
    }

    #[tokio::test]
    async fn writing_needs_a_login_a_verified_email_and_a_delivery() {
        let app = test_app(FakeStore::with_purchase("7", "MOB-1001", 42));
        let body = json!({"productId": "MOB-1001", "rating": 5, "title": "Very good", "text": "Works well every day"});

        let (status, answer) = app
            .call("POST", "/api/reviews/me/reviews", None, Some(body.clone()))
            .await;
        assert_eq!(
            (status, answer["error"].as_str()),
            (StatusCode::UNAUTHORIZED, Some("Log in first"))
        );

        let (status, answer) = app
            .call(
                "POST",
                "/api/reviews/me/reviews",
                Some("garbage"),
                Some(body.clone()),
            )
            .await;
        assert_eq!(
            (status, answer["error"].as_str()),
            (StatusCode::UNAUTHORIZED, Some(LOGIN_NOT_VALID))
        );

        let (status, answer) = app
            .write(&test_tokens::unverified("7"), "MOB-1001", 5)
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(answer["error"], "Verify your email before writing a review");

        // Customer 8 never received MOB-1001, and customer 7 never received TV-2001.
        let (status, answer) = app.write(&test_tokens::customer("8"), "MOB-1001", 5).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(
            answer["error"],
            "You can review a product once it has been delivered to you"
        );
        assert_eq!(
            app.write(&test_tokens::customer("7"), "TV-2001", 5).await.0,
            StatusCode::FORBIDDEN
        );
        assert!(app.store.reviews.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn bad_input_is_a_400_with_a_plain_message() {
        let app = test_app(FakeStore::with_purchase("7", "MOB-1001", 42));
        let token = test_tokens::customer("7");

        let (status, body) = app.write(&token, "MOB-1001", 6).await;
        assert_eq!(
            (status, body["error"].as_str()),
            (
                StatusCode::BAD_REQUEST,
                Some("rating must be a whole number from 1 to 5")
            )
        );

        let (status, body) = app.write(&token, "../x", 5).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(
            body["error"],
            "productId must be a product id, such as MOB-1001"
        );

        let raw = Request::builder()
            .method("POST")
            .uri("/api/reviews/me/reviews")
            .header("Authorization", format!("Bearer {token}"))
            .body(Body::from("not json"))
            .unwrap();
        let response = app.router.clone().oneshot(raw).await.unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);

        let huge = json!({"productId": "MOB-1001", "rating": 5, "title": "Big", "text": "x".repeat(20_000)});
        let (status, body) = app
            .call("POST", "/api/reviews/me/reviews", Some(&token), Some(huge))
            .await;
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE, "{body}");
    }

    #[tokio::test]
    async fn the_author_can_edit_and_delete_but_nobody_else_can() {
        let app = test_app(FakeStore::with_purchase("7", "MOB-1001", 42));
        let owner = test_tokens::customer("7");
        let (_, created) = app.write(&owner, "MOB-1001", 5).await;
        let path = format!(
            "/api/reviews/me/reviews/{}",
            created["id"].as_str().unwrap()
        );
        let change = json!({"rating": 3, "title": "Okay after a month", "text": "Battery got weaker after a month"});

        let (status, _) = app
            .call(
                "PUT",
                &path,
                Some(&test_tokens::customer("8")),
                Some(change.clone()),
            )
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(
            app.call("DELETE", &path, Some(&test_tokens::customer("8")), None)
                .await
                .0,
            StatusCode::NOT_FOUND
        );

        let (status, edited) = app.call("PUT", &path, Some(&owner), Some(change)).await;
        assert_eq!(status, StatusCode::OK, "{edited}");
        assert_eq!(edited["rating"], 3);
        assert_eq!(edited["title"], "Okay after a month");
        assert!(edited["editedAt"].is_string());

        assert_eq!(
            app.call("DELETE", &path, Some(&owner), None).await.0,
            StatusCode::NO_CONTENT
        );
        assert_eq!(
            app.call("DELETE", &path, Some(&owner), None).await.0,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            app.call(
                "PUT",
                "/api/reviews/me/reviews/abc",
                Some(&owner),
                Some(json!({}))
            )
            .await
            .0,
            StatusCode::NOT_FOUND
        );

        // After deleting, the product can be reviewed again.
        assert_eq!(
            app.write(&owner, "MOB-1001", 4).await.0,
            StatusCode::CREATED
        );
    }

    #[tokio::test]
    async fn my_reviews_and_what_is_left_to_review() {
        let store = FakeStore::with_purchase("7", "MOB-1001", 42);
        store.add_purchase("7", "TV-2001", 43);
        store.add_purchase("8", "FAS-3001", 44);
        let app = test_app(store);
        let token = test_tokens::customer("7");

        let (_, before) = app
            .call("GET", "/api/reviews/me/reviewable", Some(&token), None)
            .await;
        assert_eq!(before["items"].as_array().unwrap().len(), 2);

        app.write(&token, "TV-2001", 4).await;
        let (_, after) = app
            .call("GET", "/api/reviews/me/reviewable", Some(&token), None)
            .await;
        let left: Vec<_> = after["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["productId"].clone())
            .collect();
        assert_eq!(left, [json!("MOB-1001")]);
        assert_eq!(after["items"][0]["orderId"], "42");

        let (_, mine) = app
            .call("GET", "/api/reviews/me/reviews", Some(&token), None)
            .await;
        assert_eq!(mine["items"].as_array().unwrap().len(), 1);
        assert_eq!(mine["items"][0]["productName"], "Product TV-2001");
        assert_eq!(
            app.call("GET", "/api/reviews/me/reviews", None, None)
                .await
                .0,
            StatusCode::UNAUTHORIZED
        );
    }

    #[tokio::test]
    async fn the_product_page_shows_the_summary_and_a_page_of_reviews() {
        let store = FakeStore::default();
        for user in 1..=12 {
            store.add_purchase(&user.to_string(), "MOB-1001", 100 + user);
        }
        let app = test_app(store);
        for user in 1..=12 {
            let stars = if user <= 8 { 5 } else { 4 };
            assert_eq!(
                app.write(&test_tokens::customer(&user.to_string()), "MOB-1001", stars)
                    .await
                    .0,
                StatusCode::CREATED
            );
        }

        let (status, body) = app
            .call(
                "GET",
                "/api/reviews/products/MOB-1001?pageSize=5&page=3",
                None,
                None,
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["productId"], "MOB-1001");
        // 8 fives and 4 fours: 56 stars over 12 is 4.67
        assert_eq!(body["summary"]["average"], 4.7);
        assert_eq!(body["summary"]["count"], 12);
        assert_eq!(body["summary"]["stars"]["5"], 8);
        assert_eq!(body["summary"]["stars"]["4"], 4);
        assert_eq!(body["total"], 12);
        assert_eq!(body["totalPages"], 3);
        assert_eq!(body["items"].as_array().unwrap().len(), 2);
        assert_eq!(body["items"][0]["authorName"], "Demo C.");
        assert!(body["items"][0].get("authorEmail").is_none());

        let (status, empty) = app
            .call("GET", "/api/reviews/products/TV-2001", None, None)
            .await;
        assert_eq!(status, StatusCode::OK);
        assert!(empty["summary"]["average"].is_null());
        assert_eq!(empty["items"], json!([]));
    }

    #[tokio::test]
    async fn the_batch_summary_answers_for_every_id_asked() {
        let app = test_app(FakeStore::with_purchase("7", "MOB-1001", 42));
        app.write(&test_tokens::customer("7"), "MOB-1001", 4).await;

        let (status, body) = app
            .call(
                "GET",
                "/api/reviews/summary?ids=TV-2001,MOB-1001",
                None,
                None,
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            body["items"],
            json!([
                {"productId": "TV-2001", "average": null, "count": 0},
                {"productId": "MOB-1001", "average": 4.0, "count": 1}
            ])
        );
        assert_eq!(
            app.call("GET", "/api/reviews/summary", None, None).await.0,
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            app.call("GET", "/api/reviews/summary?ids=a%20b", None, None)
                .await
                .0,
            StatusCode::BAD_REQUEST
        );
    }

    #[tokio::test]
    async fn staff_can_hide_and_unhide_and_hidden_reviews_leave_the_average() {
        let store = FakeStore::with_purchase("7", "MOB-1001", 42);
        store.add_purchase("8", "MOB-1001", 43);
        let app = test_app(store);
        let (_, spam) = app.write(&test_tokens::customer("7"), "MOB-1001", 1).await;
        app.write(&test_tokens::customer("8"), "MOB-1001", 5).await;
        let id = spam["id"].as_str().unwrap();
        let admin = test_tokens::admin();

        let hide_path = format!("/api/reviews/admin/reviews/{id}/hide");
        let unhide_path = format!("/api/reviews/admin/reviews/{id}/unhide");

        let (status, body) = app
            .call(
                "POST",
                &hide_path,
                Some(&admin),
                Some(json!({"reason": "no"})),
            )
            .await;
        assert_eq!(
            (status, body["error"].as_str()),
            (
                StatusCode::BAD_REQUEST,
                Some("reason must be 3 to 200 characters")
            )
        );

        let (status, hidden) = app
            .call(
                "POST",
                &hide_path,
                Some(&admin),
                Some(json!({"reason": "Spam link"})),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{hidden}");
        assert_eq!(hidden["status"], "HIDDEN");
        assert_eq!(hidden["hiddenReason"], "Spam link");
        assert_eq!(hidden["hiddenBy"], "user1@example.com");

        let (_, product) = app
            .call("GET", "/api/reviews/products/MOB-1001", None, None)
            .await;
        assert_eq!(product["summary"]["count"], 1);
        assert_eq!(product["summary"]["average"], 5.0);
        assert_eq!(product["items"].as_array().unwrap().len(), 1);

        // The author still sees it, with the reason.
        let (_, mine) = app
            .call(
                "GET",
                "/api/reviews/me/reviews",
                Some(&test_tokens::customer("7")),
                None,
            )
            .await;
        assert_eq!(mine["items"][0]["status"], "HIDDEN");
        assert_eq!(mine["items"][0]["hiddenReason"], "Spam link");

        let (status, body) = app
            .call(
                "POST",
                &hide_path,
                Some(&admin),
                Some(json!({"reason": "Again"})),
            )
            .await;
        assert_eq!(
            (status, body["error"].as_str()),
            (StatusCode::CONFLICT, Some("This review is already hidden"))
        );

        let (status, shown) = app.call("POST", &unhide_path, Some(&admin), None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(shown["status"], "VISIBLE");
        assert!(shown["hiddenReason"].is_null());
        assert_eq!(
            app.call("POST", &unhide_path, Some(&admin), None).await.0,
            StatusCode::CONFLICT
        );

        let (_, product) = app
            .call("GET", "/api/reviews/products/MOB-1001", None, None)
            .await;
        assert_eq!(product["summary"]["average"], 3.0);
        assert_eq!(
            app.call(
                "POST",
                "/api/reviews/admin/reviews/999/unhide",
                Some(&admin),
                None
            )
            .await
            .0,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn staff_routes_need_an_admin_and_filters_are_checked() {
        let store = FakeStore::with_purchase("7", "MOB-1001", 42);
        store.add_purchase("7", "TV-2001", 43);
        let app = test_app(store);
        let customer = test_tokens::customer("7");
        app.write(&customer, "MOB-1001", 5).await;
        app.write(&customer, "TV-2001", 2).await;

        assert_eq!(
            app.call("GET", "/api/reviews/admin/reviews", None, None)
                .await
                .0,
            StatusCode::UNAUTHORIZED
        );
        let (status, body) = app
            .call("GET", "/api/reviews/admin/reviews", Some(&customer), None)
            .await;
        assert_eq!(
            (status, body["error"].as_str()),
            (StatusCode::FORBIDDEN, Some("Admins only"))
        );
        assert_eq!(
            app.call(
                "POST",
                "/api/reviews/admin/reviews/1/unhide",
                Some(&customer),
                None
            )
            .await
            .0,
            StatusCode::FORBIDDEN
        );

        let admin = test_tokens::admin();
        let (_, all) = app
            .call("GET", "/api/reviews/admin/reviews", Some(&admin), None)
            .await;
        assert_eq!(all["total"], 2);
        assert_eq!(all["items"][0]["authorEmail"], "user7@example.com");

        let (_, twos) = app
            .call(
                "GET",
                "/api/reviews/admin/reviews?rating=2",
                Some(&admin),
                None,
            )
            .await;
        assert_eq!(twos["total"], 1);
        assert_eq!(twos["items"][0]["productId"], "TV-2001");

        let (_, hidden) = app
            .call(
                "GET",
                "/api/reviews/admin/reviews?status=hidden",
                Some(&admin),
                None,
            )
            .await;
        assert_eq!(hidden["total"], 0);

        assert_eq!(
            app.call(
                "GET",
                "/api/reviews/admin/reviews?status=gone",
                Some(&admin),
                None
            )
            .await
            .0,
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            app.call(
                "GET",
                "/api/reviews/admin/reviews?rating=9",
                Some(&admin),
                None
            )
            .await
            .0,
            StatusCode::BAD_REQUEST
        );
    }

    #[tokio::test]
    async fn a_database_error_is_a_500_without_details() {
        let app = test_app(FakeStore::default());
        *app.store.down.lock().unwrap() = true;
        let (status, body) = app
            .call("GET", "/api/reviews/products/MOB-1001", None, None)
            .await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(body["error"], "Something went wrong");
    }

    #[tokio::test]
    async fn requests_are_counted_by_route_pattern() {
        let app = test_app(FakeStore::default());
        app.call("GET", "/api/reviews/products/MOB-1001", None, None)
            .await;
        app.call("GET", "/nowhere", None, None).await;
        let response = app
            .router
            .clone()
            .oneshot(Request::get("/metrics").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert!(
            response.headers()["content-type"]
                .to_str()
                .unwrap()
                .starts_with("text/plain")
        );
        let text = String::from_utf8(
            axum::body::to_bytes(response.into_body(), 1 << 20)
                .await
                .unwrap()
                .to_vec(),
        )
        .unwrap();
        assert!(
            text.contains(r#"route="/api/reviews/products/{product_id}""#),
            "{text}"
        );
        assert!(text.contains(r#"route="unmatched""#));
        assert!(text.contains(r#"service="reviews""#));
    }
}
