//! Keeps reviews, deliveries and handled event ids in PostgreSQL.
//!
//! Queries are checked when they run, not when the code compiles, so building
//! the service needs no database.

use std::time::Duration;

use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::postgres::{PgConnectOptions, PgPool, PgPoolOptions};

use crate::events::{Delivery, DeliveryStore};
use crate::review::{Paging, Review, ReviewInput, Status};

#[derive(Debug)]
pub enum StoreError {
    /// The customer already reviewed this product.
    AlreadyReviewed,
    Database(String),
}

impl std::fmt::Display for StoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            StoreError::AlreadyReviewed => write!(f, "already reviewed"),
            StoreError::Database(message) => write!(f, "{message}"),
        }
    }
}

impl From<sqlx::Error> for StoreError {
    fn from(err: sqlx::Error) -> Self {
        let unique_violation = err
            .as_database_error()
            .is_some_and(|db| db.is_unique_violation());
        if unique_violation {
            StoreError::AlreadyReviewed
        } else {
            StoreError::Database(err.to_string())
        }
    }
}

/// A product one customer received, from one delivered order.
#[derive(Debug, Clone, PartialEq, sqlx::FromRow)]
pub struct Purchase {
    pub product_id: String,
    pub product_name: String,
    pub order_id: i64,
    pub delivered_at: DateTime<Utc>,
}

/// A product the customer received and has not reviewed yet.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewablePurchase {
    pub product_id: String,
    pub product_name: String,
    pub order_id: String,
    pub delivered_at: DateTime<Utc>,
}

impl From<&Purchase> for ReviewablePurchase {
    fn from(purchase: &Purchase) -> Self {
        ReviewablePurchase {
            product_id: purchase.product_id.clone(),
            product_name: purchase.product_name.clone(),
            order_id: purchase.order_id.to_string(),
            delivered_at: purchase.delivered_at,
        }
    }
}

/// Everything needed to save a new review.
#[derive(Debug, Clone)]
pub struct NewReview {
    pub user_id: String,
    pub author_name: String,
    pub author_email: String,
    pub purchase: Purchase,
    pub input: ReviewInput,
    pub now: DateTime<Utc>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct AdminFilter {
    pub status: Option<Status>,
    pub rating: Option<i16>,
    pub product_id: Option<String>,
}

/// What the HTTP handlers need from the database. Tests pass a fake.
pub trait Store: DeliveryStore + Send + Sync + 'static {
    fn ping(&self) -> impl Future<Output = Result<(), StoreError>> + Send;

    /// One page of a product's visible reviews, newest first, and how many there are.
    fn product_reviews(
        &self,
        product_id: &str,
        paging: Paging,
    ) -> impl Future<Output = Result<(Vec<Review>, i64), StoreError>> + Send;

    /// (product id, rating, number of visible reviews) for each product and rating that has any.
    fn rating_counts(
        &self,
        product_ids: &[String],
    ) -> impl Future<Output = Result<Vec<(String, i16, i64)>, StoreError>> + Send;

    fn reviews_by_user(
        &self,
        user_id: &str,
    ) -> impl Future<Output = Result<Vec<Review>, StoreError>> + Send;

    /// Products the user received and has not reviewed, newest delivery first.
    fn reviewable(
        &self,
        user_id: &str,
    ) -> impl Future<Output = Result<Vec<Purchase>, StoreError>> + Send;

    /// The newest delivery of this product to this user, if there is one.
    fn latest_purchase(
        &self,
        user_id: &str,
        product_id: &str,
    ) -> impl Future<Output = Result<Option<Purchase>, StoreError>> + Send;

    fn create_review(
        &self,
        new: NewReview,
    ) -> impl Future<Output = Result<Review, StoreError>> + Send;

    /// Changes a review only when it belongs to the user. None means no such review of theirs.
    fn update_review(
        &self,
        id: i64,
        user_id: &str,
        input: ReviewInput,
        now: DateTime<Utc>,
    ) -> impl Future<Output = Result<Option<Review>, StoreError>> + Send;

    fn delete_review(
        &self,
        id: i64,
        user_id: &str,
    ) -> impl Future<Output = Result<bool, StoreError>> + Send;

    fn find_review(
        &self,
        id: i64,
    ) -> impl Future<Output = Result<Option<Review>, StoreError>> + Send;

    /// One page for staff, newest first, and how many match.
    fn admin_reviews(
        &self,
        filter: AdminFilter,
        paging: Paging,
    ) -> impl Future<Output = Result<(Vec<Review>, i64), StoreError>> + Send;

    /// Moves a review from one status to the other. None when it was no longer
    /// in `from`, for example because another staff member got there first.
    fn set_status(
        &self,
        id: i64,
        from: Status,
        to: Status,
        reason: Option<String>,
        by: Option<String>,
        now: DateTime<Utc>,
    ) -> impl Future<Output = Result<Option<Review>, StoreError>> + Send;
}

// ---------- PostgreSQL ----------

pub struct PgStore {
    pool: PgPool,
}

/// Opens a pool that connects on first use, so the service starts even while
/// PostgreSQL is still starting. /health/ready reports it until it answers.
pub fn open_pool(database_url: &str) -> Result<PgPool, String> {
    let options: PgConnectOptions = database_url
        .parse()
        .map_err(|err| format!("DB_URL is not a valid PostgreSQL URL: {err}"))?;
    Ok(PgPoolOptions::new()
        .max_connections(10)
        .acquire_timeout(Duration::from_secs(5))
        .connect_lazy_with(options))
}

impl PgStore {
    pub fn new(pool: PgPool) -> Self {
        PgStore { pool }
    }
}

// The columns of a review, in the order `Review` reads them.
macro_rules! review_columns {
    () => {
        "id, product_id, product_name, user_id, order_id, author_name, author_email, rating, title, body, \
         status, hidden_reason, hidden_at, hidden_by, created_at, edited_at"
    };
}

impl DeliveryStore for PgStore {
    async fn record_delivery(&self, delivery: &Delivery) -> Result<bool, StoreError> {
        let mut tx = self.pool.begin().await?;

        let first_time = sqlx::query(
            "INSERT INTO processed_events (event_id, event_type, processed_at) VALUES ($1, 'ORDER_DELIVERED', now())
             ON CONFLICT (event_id) DO NOTHING",
        )
        .bind(&delivery.event_id)
        .execute(&mut *tx)
        .await?
        .rows_affected()
            == 1;
        if !first_time {
            return Ok(false);
        }

        for item in &delivery.items {
            sqlx::query(
                "INSERT INTO purchases (user_id, product_id, order_id, product_name, delivered_at)
                 VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (user_id, product_id, order_id)
                 DO UPDATE SET product_name = EXCLUDED.product_name, delivered_at = EXCLUDED.delivered_at",
            )
            .bind(&delivery.user_id)
            .bind(&item.product_id)
            .bind(delivery.order_id)
            .bind(&item.name)
            .bind(delivery.delivered_at)
            .execute(&mut *tx)
            .await?;
        }

        tx.commit().await?;
        Ok(true)
    }
}

impl Store for PgStore {
    async fn ping(&self) -> Result<(), StoreError> {
        sqlx::query("SELECT 1").execute(&self.pool).await?;
        Ok(())
    }

    async fn product_reviews(
        &self,
        product_id: &str,
        paging: Paging,
    ) -> Result<(Vec<Review>, i64), StoreError> {
        let total: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM reviews WHERE product_id = $1 AND status = 'VISIBLE'",
        )
        .bind(product_id)
        .fetch_one(&self.pool)
        .await?;
        let items = sqlx::query_as::<_, Review>(concat!(
            "SELECT ",
            review_columns!(),
            " FROM reviews WHERE product_id = $1 AND status = 'VISIBLE'
              ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3"
        ))
        .bind(product_id)
        .bind(paging.page_size)
        .bind(paging.offset())
        .fetch_all(&self.pool)
        .await?;
        Ok((items, total))
    }

    async fn rating_counts(
        &self,
        product_ids: &[String],
    ) -> Result<Vec<(String, i16, i64)>, StoreError> {
        let rows = sqlx::query_as::<_, (String, i16, i64)>(
            "SELECT product_id, rating, COUNT(*) FROM reviews
             WHERE status = 'VISIBLE' AND product_id = ANY($1)
             GROUP BY product_id, rating",
        )
        .bind(product_ids)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows)
    }

    async fn reviews_by_user(&self, user_id: &str) -> Result<Vec<Review>, StoreError> {
        let rows = sqlx::query_as::<_, Review>(concat!(
            "SELECT ",
            review_columns!(),
            " FROM reviews WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 500"
        ))
        .bind(user_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows)
    }

    async fn reviewable(&self, user_id: &str) -> Result<Vec<Purchase>, StoreError> {
        let rows = sqlx::query_as::<_, Purchase>(
            "SELECT product_id, product_name, order_id, delivered_at FROM (
                 SELECT DISTINCT ON (p.product_id) p.product_id, p.product_name, p.order_id, p.delivered_at
                 FROM purchases p
                 WHERE p.user_id = $1
                   AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.user_id = p.user_id AND r.product_id = p.product_id)
                 ORDER BY p.product_id, p.delivered_at DESC
             ) latest
             ORDER BY delivered_at DESC, product_id
             LIMIT 500",
        )
        .bind(user_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows)
    }

    async fn latest_purchase(
        &self,
        user_id: &str,
        product_id: &str,
    ) -> Result<Option<Purchase>, StoreError> {
        let row = sqlx::query_as::<_, Purchase>(
            "SELECT product_id, product_name, order_id, delivered_at FROM purchases
             WHERE user_id = $1 AND product_id = $2
             ORDER BY delivered_at DESC LIMIT 1",
        )
        .bind(user_id)
        .bind(product_id)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row)
    }

    async fn create_review(&self, new: NewReview) -> Result<Review, StoreError> {
        // The unique index on (user_id, product_id) turns a second review into
        // StoreError::AlreadyReviewed, even when two requests race.
        let review = sqlx::query_as::<_, Review>(concat!(
            "INSERT INTO reviews (product_id, product_name, user_id, order_id, author_name, author_email,
                                  rating, title, body, status, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'VISIBLE', $10)
             RETURNING ",
            review_columns!()
        ))
        .bind(&new.purchase.product_id)
        .bind(&new.purchase.product_name)
        .bind(&new.user_id)
        .bind(new.purchase.order_id)
        .bind(&new.author_name)
        .bind(&new.author_email)
        .bind(new.input.rating)
        .bind(&new.input.title)
        .bind(&new.input.text)
        .bind(new.now)
        .fetch_one(&self.pool)
        .await?;
        Ok(review)
    }

    async fn update_review(
        &self,
        id: i64,
        user_id: &str,
        input: ReviewInput,
        now: DateTime<Utc>,
    ) -> Result<Option<Review>, StoreError> {
        let review = sqlx::query_as::<_, Review>(concat!(
            "UPDATE reviews SET rating = $3, title = $4, body = $5, edited_at = $6
             WHERE id = $1 AND user_id = $2
             RETURNING ",
            review_columns!()
        ))
        .bind(id)
        .bind(user_id)
        .bind(input.rating)
        .bind(&input.title)
        .bind(&input.text)
        .bind(now)
        .fetch_optional(&self.pool)
        .await?;
        Ok(review)
    }

    async fn delete_review(&self, id: i64, user_id: &str) -> Result<bool, StoreError> {
        let deleted = sqlx::query("DELETE FROM reviews WHERE id = $1 AND user_id = $2")
            .bind(id)
            .bind(user_id)
            .execute(&self.pool)
            .await?
            .rows_affected();
        Ok(deleted == 1)
    }

    async fn find_review(&self, id: i64) -> Result<Option<Review>, StoreError> {
        let review = sqlx::query_as::<_, Review>(concat!(
            "SELECT ",
            review_columns!(),
            " FROM reviews WHERE id = $1"
        ))
        .bind(id)
        .fetch_optional(&self.pool)
        .await?;
        Ok(review)
    }

    async fn admin_reviews(
        &self,
        filter: AdminFilter,
        paging: Paging,
    ) -> Result<(Vec<Review>, i64), StoreError> {
        // A filter left empty is NULL, and "NULL IS NULL" lets every row through.
        let status = filter.status.map(Status::as_str);
        let total: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM reviews
             WHERE ($1::text IS NULL OR status = $1)
               AND ($2::smallint IS NULL OR rating = $2)
               AND ($3::text IS NULL OR product_id = $3)",
        )
        .bind(status)
        .bind(filter.rating)
        .bind(&filter.product_id)
        .fetch_one(&self.pool)
        .await?;
        let items = sqlx::query_as::<_, Review>(concat!(
            "SELECT ",
            review_columns!(),
            " FROM reviews
              WHERE ($1::text IS NULL OR status = $1)
                AND ($2::smallint IS NULL OR rating = $2)
                AND ($3::text IS NULL OR product_id = $3)
              ORDER BY created_at DESC, id DESC LIMIT $4 OFFSET $5"
        ))
        .bind(status)
        .bind(filter.rating)
        .bind(&filter.product_id)
        .bind(paging.page_size)
        .bind(paging.offset())
        .fetch_all(&self.pool)
        .await?;
        Ok((items, total))
    }

    async fn set_status(
        &self,
        id: i64,
        from: Status,
        to: Status,
        reason: Option<String>,
        by: Option<String>,
        now: DateTime<Utc>,
    ) -> Result<Option<Review>, StoreError> {
        let hidden_at = (to == Status::Hidden).then_some(now);
        let review = sqlx::query_as::<_, Review>(concat!(
            "UPDATE reviews SET status = $3, hidden_reason = $4, hidden_at = $5, hidden_by = $6
             WHERE id = $1 AND status = $2
             RETURNING ",
            review_columns!()
        ))
        .bind(id)
        .bind(from.as_str())
        .bind(to.as_str())
        .bind(reason)
        .bind(hidden_at)
        .bind(by)
        .fetch_optional(&self.pool)
        .await?;
        Ok(review)
    }
}

// ---------- A fake for the tests ----------

#[cfg(test)]
pub mod fake {
    use super::*;
    use std::collections::HashSet;
    use std::sync::Mutex;

    /// Keeps everything in memory and follows the same rules as the tables:
    /// one review per user and product, one row per event id.
    #[derive(Default)]
    pub struct FakeStore {
        pub reviews: Mutex<Vec<Review>>,
        pub purchases: Mutex<Vec<(String, Purchase)>>,
        pub events: Mutex<HashSet<String>>,
        pub down: Mutex<bool>,
    }

    impl FakeStore {
        pub fn with_purchase(user_id: &str, product_id: &str, order_id: i64) -> Self {
            let store = FakeStore::default();
            store.add_purchase(user_id, product_id, order_id);
            store
        }

        pub fn add_purchase(&self, user_id: &str, product_id: &str, order_id: i64) {
            self.purchases.lock().unwrap().push((
                user_id.to_string(),
                Purchase {
                    product_id: product_id.to_string(),
                    product_name: format!("Product {product_id}"),
                    order_id,
                    delivered_at: Utc::now(),
                },
            ));
        }

        fn check(&self) -> Result<(), StoreError> {
            if *self.down.lock().unwrap() {
                Err(StoreError::Database("connection refused".into()))
            } else {
                Ok(())
            }
        }

        fn page(mut list: Vec<Review>, paging: Paging) -> (Vec<Review>, i64) {
            list.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(b.id.cmp(&a.id)));
            let total = list.len() as i64;
            let items = list
                .into_iter()
                .skip(paging.offset() as usize)
                .take(paging.page_size as usize)
                .collect();
            (items, total)
        }
    }

    impl DeliveryStore for FakeStore {
        async fn record_delivery(&self, delivery: &Delivery) -> Result<bool, StoreError> {
            self.check()?;
            if !self
                .events
                .lock()
                .unwrap()
                .insert(delivery.event_id.clone())
            {
                return Ok(false);
            }
            for item in &delivery.items {
                self.add_purchase(&delivery.user_id, &item.product_id, delivery.order_id);
            }
            Ok(true)
        }
    }

    impl Store for FakeStore {
        async fn ping(&self) -> Result<(), StoreError> {
            self.check()
        }

        async fn product_reviews(
            &self,
            product_id: &str,
            paging: Paging,
        ) -> Result<(Vec<Review>, i64), StoreError> {
            self.check()?;
            let list = self
                .reviews
                .lock()
                .unwrap()
                .iter()
                .filter(|r| r.product_id == product_id && r.status() == Status::Visible)
                .cloned()
                .collect();
            Ok(Self::page(list, paging))
        }

        async fn rating_counts(
            &self,
            product_ids: &[String],
        ) -> Result<Vec<(String, i16, i64)>, StoreError> {
            self.check()?;
            let mut counts: Vec<(String, i16, i64)> = Vec::new();
            for review in self.reviews.lock().unwrap().iter() {
                if review.status() != Status::Visible || !product_ids.contains(&review.product_id) {
                    continue;
                }
                match counts
                    .iter_mut()
                    .find(|(id, rating, _)| *id == review.product_id && *rating == review.rating)
                {
                    Some(row) => row.2 += 1,
                    None => counts.push((review.product_id.clone(), review.rating, 1)),
                }
            }
            Ok(counts)
        }

        async fn reviews_by_user(&self, user_id: &str) -> Result<Vec<Review>, StoreError> {
            self.check()?;
            Ok(self
                .reviews
                .lock()
                .unwrap()
                .iter()
                .filter(|r| r.user_id == user_id)
                .cloned()
                .collect())
        }

        async fn reviewable(&self, user_id: &str) -> Result<Vec<Purchase>, StoreError> {
            self.check()?;
            let reviews = self.reviews.lock().unwrap();
            let mut list: Vec<Purchase> = Vec::new();
            for (owner, purchase) in self.purchases.lock().unwrap().iter() {
                let reviewed = reviews
                    .iter()
                    .any(|r| r.user_id == *owner && r.product_id == purchase.product_id);
                if owner == user_id
                    && !reviewed
                    && !list.iter().any(|p| p.product_id == purchase.product_id)
                {
                    list.push(purchase.clone());
                }
            }
            Ok(list)
        }

        async fn latest_purchase(
            &self,
            user_id: &str,
            product_id: &str,
        ) -> Result<Option<Purchase>, StoreError> {
            self.check()?;
            Ok(self
                .purchases
                .lock()
                .unwrap()
                .iter()
                .filter(|(owner, p)| owner == user_id && p.product_id == product_id)
                .map(|(_, p)| p.clone())
                .max_by_key(|p| p.delivered_at))
        }

        async fn create_review(&self, new: NewReview) -> Result<Review, StoreError> {
            self.check()?;
            let mut reviews = self.reviews.lock().unwrap();
            if reviews
                .iter()
                .any(|r| r.user_id == new.user_id && r.product_id == new.purchase.product_id)
            {
                return Err(StoreError::AlreadyReviewed);
            }
            let review = Review {
                id: reviews.iter().map(|r| r.id).max().unwrap_or(0) + 1,
                product_id: new.purchase.product_id,
                product_name: new.purchase.product_name,
                user_id: new.user_id,
                order_id: new.purchase.order_id,
                author_name: new.author_name,
                author_email: new.author_email,
                rating: new.input.rating,
                title: new.input.title,
                body: new.input.text,
                status: Status::Visible.as_str().into(),
                hidden_reason: None,
                hidden_at: None,
                hidden_by: None,
                created_at: new.now,
                edited_at: None,
            };
            reviews.push(review.clone());
            Ok(review)
        }

        async fn update_review(
            &self,
            id: i64,
            user_id: &str,
            input: ReviewInput,
            now: DateTime<Utc>,
        ) -> Result<Option<Review>, StoreError> {
            self.check()?;
            let mut reviews = self.reviews.lock().unwrap();
            let Some(review) = reviews
                .iter_mut()
                .find(|r| r.id == id && r.user_id == user_id)
            else {
                return Ok(None);
            };
            review.rating = input.rating;
            review.title = input.title;
            review.body = input.text;
            review.edited_at = Some(now);
            Ok(Some(review.clone()))
        }

        async fn delete_review(&self, id: i64, user_id: &str) -> Result<bool, StoreError> {
            self.check()?;
            let mut reviews = self.reviews.lock().unwrap();
            let before = reviews.len();
            reviews.retain(|r| !(r.id == id && r.user_id == user_id));
            Ok(reviews.len() < before)
        }

        async fn find_review(&self, id: i64) -> Result<Option<Review>, StoreError> {
            self.check()?;
            Ok(self
                .reviews
                .lock()
                .unwrap()
                .iter()
                .find(|r| r.id == id)
                .cloned())
        }

        async fn admin_reviews(
            &self,
            filter: AdminFilter,
            paging: Paging,
        ) -> Result<(Vec<Review>, i64), StoreError> {
            self.check()?;
            let list = self
                .reviews
                .lock()
                .unwrap()
                .iter()
                .filter(|r| filter.status.is_none_or(|status| r.status() == status))
                .filter(|r| filter.rating.is_none_or(|rating| r.rating == rating))
                .filter(|r| {
                    filter
                        .product_id
                        .as_ref()
                        .is_none_or(|id| r.product_id == *id)
                })
                .cloned()
                .collect();
            Ok(Self::page(list, paging))
        }

        async fn set_status(
            &self,
            id: i64,
            from: Status,
            to: Status,
            reason: Option<String>,
            by: Option<String>,
            now: DateTime<Utc>,
        ) -> Result<Option<Review>, StoreError> {
            self.check()?;
            let mut reviews = self.reviews.lock().unwrap();
            let Some(review) = reviews
                .iter_mut()
                .find(|r| r.id == id && r.status() == from)
            else {
                return Ok(None);
            };
            review.status = to.as_str().into();
            review.hidden_reason = reason;
            review.hidden_by = by;
            review.hidden_at = (to == Status::Hidden).then_some(now);
            Ok(Some(review.clone()))
        }
    }
}
