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
