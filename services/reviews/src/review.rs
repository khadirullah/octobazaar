//! A review, the checks on what customers and staff send, and the three ways a
//! review is shown: to anyone, to its author, and to staff.

use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::Value;

pub const TITLE_MIN: usize = 3;
pub const TITLE_MAX: usize = 80;
pub const TEXT_MIN: usize = 10;
pub const TEXT_MAX: usize = 1000;
pub const REASON_MIN: usize = 3;
pub const REASON_MAX: usize = 200;

const PRODUCT_ID_MAX: usize = 40;
/// Enough for two pages of product cards in one call.
pub const SUMMARY_IDS_MAX: usize = 60;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Visible,
    Hidden,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Status::Visible => "VISIBLE",
            Status::Hidden => "HIDDEN",
        }
    }

    pub fn parse(text: &str) -> Option<Status> {
        match text.to_ascii_uppercase().as_str() {
            "VISIBLE" => Some(Status::Visible),
            "HIDDEN" => Some(Status::Hidden),
            _ => None,
        }
    }
}

/// One review, as stored.
#[derive(Debug, Clone, PartialEq, sqlx::FromRow)]
pub struct Review {
    pub id: i64,
    pub product_id: String,
    pub product_name: String,
    pub user_id: String,
    pub order_id: i64,
    pub author_name: String,
    pub author_email: String,
    pub rating: i16,
    pub title: String,
    pub body: String,
    pub status: String,
    pub hidden_reason: Option<String>,
    pub hidden_at: Option<DateTime<Utc>>,
    pub hidden_by: Option<String>,
    pub created_at: DateTime<Utc>,
    pub edited_at: Option<DateTime<Utc>>,
}

impl Review {
    pub fn status(&self) -> Status {
        Status::parse(&self.status).unwrap_or(Status::Visible)
    }
}

/// What anyone can see. No user id or email, and only the first name and the
/// first letter of the last name.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicReview {
    pub id: String,
    pub product_id: String,
    pub author_name: String,
    pub rating: i16,
    pub title: String,
    pub text: String,
    pub verified_purchase: bool,
    pub created_at: DateTime<Utc>,
    pub edited_at: Option<DateTime<Utc>>,
}

/// What the author sees, including whether staff hid it and why.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnReview {
    pub id: String,
    pub product_id: String,
    pub product_name: String,
    pub order_id: String,
    pub rating: i16,
    pub title: String,
    pub text: String,
    pub verified_purchase: bool,
    pub status: &'static str,
    pub hidden_reason: Option<String>,
    pub created_at: DateTime<Utc>,
    pub edited_at: Option<DateTime<Utc>>,
}

/// What staff see.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminReview {
    pub id: String,
    pub product_id: String,
    pub product_name: String,
    pub order_id: String,
    pub user_id: String,
    pub author_name: String,
    pub author_email: String,
    pub rating: i16,
    pub title: String,
    pub text: String,
    pub verified_purchase: bool,
    pub status: &'static str,
    pub hidden_reason: Option<String>,
    pub hidden_at: Option<DateTime<Utc>>,
    pub hidden_by: Option<String>,
    pub created_at: DateTime<Utc>,
    pub edited_at: Option<DateTime<Utc>>,
}

// Only customers whose order was delivered can write a review, so every review
// is a verified purchase. The field is still sent, so the apps never have to guess.
const VERIFIED_PURCHASE: bool = true;

impl From<&Review> for PublicReview {
    fn from(review: &Review) -> Self {
        PublicReview {
            id: review.id.to_string(),
            product_id: review.product_id.clone(),
            author_name: short_name(&review.author_name),
            rating: review.rating,
            title: review.title.clone(),
            text: review.body.clone(),
            verified_purchase: VERIFIED_PURCHASE,
            created_at: review.created_at,
            edited_at: review.edited_at,
        }
    }
}

impl From<&Review> for OwnReview {
    fn from(review: &Review) -> Self {
        OwnReview {
            id: review.id.to_string(),
            product_id: review.product_id.clone(),
            product_name: review.product_name.clone(),
            order_id: review.order_id.to_string(),
            rating: review.rating,
            title: review.title.clone(),
            text: review.body.clone(),
            verified_purchase: VERIFIED_PURCHASE,
            status: review.status().as_str(),
            hidden_reason: review.hidden_reason.clone(),
            created_at: review.created_at,
            edited_at: review.edited_at,
        }
    }
}

impl From<&Review> for AdminReview {
    fn from(review: &Review) -> Self {
        AdminReview {
            id: review.id.to_string(),
            product_id: review.product_id.clone(),
            product_name: review.product_name.clone(),
            order_id: review.order_id.to_string(),
            user_id: review.user_id.clone(),
            author_name: review.author_name.clone(),
            author_email: review.author_email.clone(),
            rating: review.rating,
            title: review.title.clone(),
            text: review.body.clone(),
            verified_purchase: VERIFIED_PURCHASE,
            status: review.status().as_str(),
            hidden_reason: review.hidden_reason.clone(),
            hidden_at: review.hidden_at,
            hidden_by: review.hidden_by.clone(),
            created_at: review.created_at,
            edited_at: review.edited_at,
        }
    }
}

/// "Demo Customer" becomes "Demo C.", and "Demo" stays "Demo". A blank name becomes
/// "Customer", so a review never shows an empty author.
pub fn short_name(full_name: &str) -> String {
    let mut words = full_name.split_whitespace();
    let Some(first) = words.next() else {
        return "Customer".to_string();
    };
    match words.last().and_then(|last| last.chars().next()) {
        Some(initial) => format!("{first} {}.", initial.to_uppercase()),
        None => first.to_string(),
    }
}

// ---------- Checks on what customers and staff send ----------

#[derive(Debug, Clone, PartialEq)]
pub struct ReviewInput {
    pub rating: i16,
    pub title: String,
    pub text: String,
}

/// Reads `{rating, title, text}`. Spaces at the ends are dropped, the title is
/// one line, and the text keeps its line breaks.
pub fn review_input(body: &[u8]) -> Result<ReviewInput, String> {
    let value = json_object(body, r#"{"rating": 5, "title": "...", "text": "..."}"#)?;

    let rating = match value.get("rating") {
        Some(Value::Number(number)) => number.as_i64().filter(|stars| (1..=5).contains(stars)),
        _ => None,
    }
    .ok_or("rating must be a whole number from 1 to 5")?;

    let title = one_line(text_field(&value, "title"));
    check_length("title", &title, TITLE_MIN, TITLE_MAX)?;

    let text = clean_text(text_field(&value, "text"));
    check_length("text", &text, TEXT_MIN, TEXT_MAX)?;

    Ok(ReviewInput {
        rating: rating as i16,
        title,
        text,
    })
}

/// Reads `{reason}` for hiding a review.
pub fn hide_reason(body: &[u8]) -> Result<String, String> {
    let value = json_object(body, r#"{"reason": "..."}"#)?;
    let reason = one_line(text_field(&value, "reason"));
    check_length("reason", &reason, REASON_MIN, REASON_MAX)?;
    Ok(reason)
}

/// Product ids look like `MOB-1001`: letters, digits, dashes and underscores.
pub fn check_product_id(id: &str) -> Result<(), String> {
    let fits = !id.is_empty()
        && id.len() <= PRODUCT_ID_MAX
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if fits {
        Ok(())
    } else {
        Err("Product not found".to_string())
    }
}

/// Reads `ids=MOB-1001,TV-2001` for the batch summary. Repeats are dropped and
/// the order is kept.
pub fn product_ids(list: &str) -> Result<Vec<String>, String> {
    let mut ids: Vec<String> = Vec::new();
    for id in list.split(',').map(str::trim).filter(|id| !id.is_empty()) {
        if check_product_id(id).is_err() {
            return Err(format!("{id:?} is not a product id"));
        }
        if !ids.iter().any(|seen| seen == id) {
            ids.push(id.to_string());
        }
    }
    if ids.is_empty() {
        return Err(
            "ids must list at least one product id, such as ids=MOB-1001,TV-2001".to_string(),
        );
    }
    if ids.len() > SUMMARY_IDS_MAX {
        return Err(format!("ids can list at most {SUMMARY_IDS_MAX} products"));
    }
    Ok(ids)
}

fn json_object(body: &[u8], example: &str) -> Result<serde_json::Map<String, Value>, String> {
    match serde_json::from_slice::<Value>(body) {
        Ok(Value::Object(map)) => Ok(map),
        _ => Err(format!("Body must be JSON like {example}")),
    }
}

fn text_field<'a>(value: &'a serde_json::Map<String, Value>, name: &str) -> &'a str {
    value.get(name).and_then(Value::as_str).unwrap_or("")
}

/// Every run of spaces, tabs or line breaks becomes one space.
fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Keeps line breaks, drops other control characters and the spaces at the ends.
fn clean_text(text: &str) -> String {
    text.replace("\r\n", "\n")
        .chars()
        .filter(|c| *c == '\n' || !c.is_control())
        .collect::<String>()
        .trim()
        .to_string()
}

/// Counts characters, not bytes, so "₹" or "é" counts as one, the same way the
/// shop counts them in the browser.
fn check_length(name: &str, text: &str, min: usize, max: usize) -> Result<(), String> {
    let length = text.chars().count();
    if length < min || length > max {
        return Err(format!("{name} must be {min} to {max} characters"));
    }
    Ok(())
}

// ---------- Paging ----------

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Paging {
    pub page: i64,
    pub page_size: i64,
}

impl Paging {
    /// Missing or unreadable values fall back to page 1 and the default size.
    pub fn from_query(
        page: Option<&str>,
        page_size: Option<&str>,
        default_size: i64,
        max_size: i64,
    ) -> Paging {
        let read = |text: Option<&str>, fallback: i64| {
            text.and_then(|t| t.trim().parse::<i64>().ok())
                .unwrap_or(fallback)
        };
        Paging {
            page: read(page, 1).clamp(1, 100_000),
            page_size: read(page_size, default_size).clamp(1, max_size),
        }
    }

    pub fn offset(&self) -> i64 {
        (self.page - 1) * self.page_size
    }

    pub fn total_pages(&self, total: i64) -> i64 {
        (total + self.page_size - 1) / self.page_size
    }
}

// ---------- Staff actions ----------

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Moderation {
    Hide,
    Unhide,
}

/// The one rule for hiding: hide only what is visible, unhide only what is hidden.
pub fn next_status(current: Status, action: Moderation) -> Result<Status, &'static str> {
    match (current, action) {
        (Status::Visible, Moderation::Hide) => Ok(Status::Hidden),
        (Status::Hidden, Moderation::Unhide) => Ok(Status::Visible),
        (Status::Hidden, Moderation::Hide) => Err("This review is already hidden"),
        (Status::Visible, Moderation::Unhide) => Err("This review is not hidden"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn input(value: Value) -> Result<ReviewInput, String> {
        review_input(value.to_string().as_bytes())
    }

    #[test]
    fn accepts_a_good_review_and_trims_it() {
        let got = input(json!({"rating": 4, "title": "  Great   phone ", "text": "  Battery lasts\r\ntwo days.  "})).unwrap();
        assert_eq!(
            got,
            ReviewInput {
                rating: 4,
                title: "Great phone".into(),
                text: "Battery lasts\ntwo days.".into()
            }
        );
    }

    #[test]
    fn rating_must_be_a_whole_number_from_1_to_5() {
        for bad in [
            json!(0),
            json!(6),
            json!(4.5),
            json!("5"),
            json!(null),
            json!(-1),
        ] {
            let err =
                input(json!({"rating": bad, "title": "Good one", "text": "Works well every day"}))
                    .unwrap_err();
            assert_eq!(
                err, "rating must be a whole number from 1 to 5",
                "for {bad}"
            );
        }
        let err = input(json!({"title": "Good one", "text": "Works well every day"})).unwrap_err();
        assert_eq!(err, "rating must be a whole number from 1 to 5");
        assert_eq!(
            input(json!({"rating": 1, "title": "Bad one", "text": "Broke on day two"}))
                .unwrap()
                .rating,
            1
        );
    }

    #[test]
    fn title_and_text_have_length_limits() {
        let ok_text = "Works well every day";
        assert_eq!(
            input(json!({"rating": 5, "title": "Ok", "text": ok_text})).unwrap_err(),
            "title must be 3 to 80 characters"
        );
        assert!(input(json!({"rating": 5, "title": "a".repeat(80), "text": ok_text})).is_ok());
        assert!(input(json!({"rating": 5, "title": "a".repeat(81), "text": ok_text})).is_err());
        assert_eq!(
            input(json!({"rating": 5, "title": "Good", "text": "Too short"})).unwrap_err(),
            "text must be 10 to 1000 characters"
        );
        assert!(input(json!({"rating": 5, "title": "Good", "text": "a".repeat(1000)})).is_ok());
        assert!(input(json!({"rating": 5, "title": "Good", "text": "a".repeat(1001)})).is_err());
        // Spaces alone do not count.
        assert!(input(json!({"rating": 5, "title": "     ", "text": ok_text})).is_err());
    }

    #[test]
    fn counts_characters_not_bytes() {
        // 80 rupee signs are 240 bytes but 80 characters.
        assert!(
            input(json!({"rating": 5, "title": "₹".repeat(80), "text": "é".repeat(10)})).is_ok()
        );
    }

    #[test]
    fn drops_control_characters_but_keeps_line_breaks() {
        let got = input(
            json!({"rating": 3, "title": "Fine\tTV", "text": "Line one\u{0007}\n\nLine two"}),
        )
        .unwrap();
        assert_eq!(got.title, "Fine TV");
        assert_eq!(got.text, "Line one\n\nLine two");
    }

    #[test]
    fn body_must_be_a_json_object() {
        assert!(
            review_input(b"not json")
                .unwrap_err()
                .starts_with("Body must be JSON")
        );
        assert!(
            review_input(b"[1, 2]")
                .unwrap_err()
                .starts_with("Body must be JSON")
        );
        assert!(
            review_input(b"")
                .unwrap_err()
                .starts_with("Body must be JSON")
        );
    }

    #[test]
    fn hide_needs_a_reason() {
        assert_eq!(
            hide_reason(br#"{"reason": " Spam  link "}"#).unwrap(),
            "Spam link"
        );
        assert_eq!(
            hide_reason(br#"{"reason": "no"}"#).unwrap_err(),
            "reason must be 3 to 200 characters"
        );
        assert!(hide_reason(br#"{}"#).is_err());
    }

    #[test]
    fn product_ids_look_like_catalog_ids() {
        assert!(check_product_id("MOB-1001").is_ok());
        assert!(check_product_id("TV_2001").is_ok());
        assert!(check_product_id("").is_err());
        assert!(check_product_id("../etc").is_err());
        assert!(check_product_id(&"A".repeat(41)).is_err());
    }

    #[test]
    fn reads_a_list_of_ids_for_the_summary() {
        assert_eq!(
            product_ids("MOB-1001, TV-2001,MOB-1001,").unwrap(),
            vec!["MOB-1001", "TV-2001"]
        );
        assert!(product_ids("").is_err());
        assert!(product_ids("MOB-1001,bad id").is_err());
        let many = (0..61)
            .map(|n| format!("P-{n}"))
            .collect::<Vec<_>>()
            .join(",");
        assert_eq!(
            product_ids(&many).unwrap_err(),
            "ids can list at most 60 products"
        );
    }

    #[test]
    fn short_names_keep_privacy() {
        assert_eq!(short_name("Demo Customer"), "Demo C.");
        assert_eq!(short_name("  Guest  Middle  User "), "Guest U.");
        assert_eq!(short_name("Demo"), "Demo");
        assert_eq!(short_name("demo customer"), "demo C.");
        assert_eq!(short_name("   "), "Customer");
    }

    #[test]
    fn paging_falls_back_and_clamps() {
        assert_eq!(
            Paging::from_query(None, None, 10, 50),
            Paging {
                page: 1,
                page_size: 10
            }
        );
        assert_eq!(
            Paging::from_query(Some("3"), Some("500"), 10, 50),
            Paging {
                page: 3,
                page_size: 50
            }
        );
        assert_eq!(
            Paging::from_query(Some("-2"), Some("abc"), 10, 50),
            Paging {
                page: 1,
                page_size: 10
            }
        );
        let paging = Paging {
            page: 3,
            page_size: 10,
        };
        assert_eq!(paging.offset(), 20);
        assert_eq!(paging.total_pages(0), 0);
        assert_eq!(paging.total_pages(21), 3);
    }

    #[test]
    fn hide_and_unhide_only_move_one_way_each() {
        assert_eq!(
            next_status(Status::Visible, Moderation::Hide),
            Ok(Status::Hidden)
        );
        assert_eq!(
            next_status(Status::Hidden, Moderation::Unhide),
            Ok(Status::Visible)
        );
        assert_eq!(
            next_status(Status::Hidden, Moderation::Hide),
            Err("This review is already hidden")
        );
        assert_eq!(
            next_status(Status::Visible, Moderation::Unhide),
            Err("This review is not hidden")
        );
    }

    #[test]
    fn the_public_view_hides_who_wrote_it() {
        let review = sample();
        let public = serde_json::to_value(PublicReview::from(&review)).unwrap();
        assert_eq!(public["id"], "12");
        assert_eq!(public["authorName"], "Demo C.");
        assert_eq!(public["text"], "Battery lasts two days");
        assert_eq!(public["verifiedPurchase"], true);
        assert!(public.get("userId").is_none());
        assert!(public.get("authorEmail").is_none());
        assert!(public["editedAt"].is_null());

        let admin = serde_json::to_value(AdminReview::from(&review)).unwrap();
        assert_eq!(admin["authorEmail"], "demo.customer@example.com");
        assert_eq!(admin["orderId"], "42");
        assert_eq!(admin["status"], "VISIBLE");
    }

    pub fn sample() -> Review {
        Review {
            id: 12,
            product_id: "MOB-1001".into(),
            product_name: "Zentro Nova 5G".into(),
            user_id: "7".into(),
            order_id: 42,
            author_name: "Demo Customer".into(),
            author_email: "demo.customer@example.com".into(),
            rating: 5,
            title: "Great phone".into(),
            body: "Battery lasts two days".into(),
            status: "VISIBLE".into(),
            hidden_reason: None,
            hidden_at: None,
            hidden_by: None,
            created_at: Utc::now(),
            edited_at: None,
        }
    }
}
