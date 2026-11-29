//! The numbers shown next to a product: the average, the count and how many
//! reviews gave each number of stars. Only visible reviews are counted.

use serde::Serialize;

/// How many visible reviews gave 5, 4, 3, 2 and 1 stars.
#[derive(Debug, Default, Clone, PartialEq, Serialize)]
pub struct StarCounts {
    #[serde(rename = "5")]
    pub five: i64,
    #[serde(rename = "4")]
    pub four: i64,
    #[serde(rename = "3")]
    pub three: i64,
    #[serde(rename = "2")]
    pub two: i64,
    #[serde(rename = "1")]
    pub one: i64,
}

impl StarCounts {
    fn add(&mut self, rating: i16, count: i64) {
        match rating {
            5 => self.five += count,
            4 => self.four += count,
            3 => self.three += count,
            2 => self.two += count,
            1 => self.one += count,
            // The database refuses any other rating, so nothing else can arrive.
            _ => {}
        }
    }

    pub fn total(&self) -> i64 {
        self.five + self.four + self.three + self.two + self.one
    }

    fn total_stars(&self) -> i64 {
        5 * self.five + 4 * self.four + 3 * self.three + 2 * self.two + self.one
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Summary {
    /// Rounded to one decimal, such as 4.3. None while there are no reviews.
    pub average: Option<f64>,
    pub count: i64,
    pub stars: StarCounts,
}

/// Builds the summary from (rating, number of reviews) pairs, the shape a
/// `GROUP BY rating` query returns.
pub fn summarize(counts: impl IntoIterator<Item = (i16, i64)>) -> Summary {
    let mut stars = StarCounts::default();
    for (rating, count) in counts {
        stars.add(rating, count);
    }
    let count = stars.total();
    Summary {
        average: average_in_tenths(stars.total_stars(), count).map(|tenths| tenths as f64 / 10.0),
        count,
        stars,
    }
}

/// The average times ten, rounded half up, in whole numbers so no float
/// rounding can creep in. 13 stars over 3 reviews is 4.333, which gives 43.
pub fn average_in_tenths(total_stars: i64, count: i64) -> Option<i64> {
    if count <= 0 {
        return None;
    }
    Some((total_stars * 20 + count) / (count * 2))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_reviews_means_no_average() {
        let summary = summarize([]);
        assert_eq!(summary.average, None);
        assert_eq!(summary.count, 0);
        assert_eq!(summary.stars, StarCounts::default());
    }

    #[test]
    fn rounds_the_average_to_one_decimal() {
        // 5 + 4 + 4 = 13 over 3 is 4.333
        assert_eq!(summarize([(5, 1), (4, 2)]).average, Some(4.3));
        // 5 + 4 is 4.5 exactly
        assert_eq!(summarize([(5, 1), (4, 1)]).average, Some(4.5));
        // 5 + 4 + 4 + 4 = 17 over 4 is 4.25, which rounds half up to 4.3
        assert_eq!(summarize([(5, 1), (4, 3)]).average, Some(4.3));
        // 2 + 1 + 1 = 4 over 3 is 1.333
        assert_eq!(summarize([(2, 1), (1, 2)]).average, Some(1.3));
        assert_eq!(summarize([(1, 7)]).average, Some(1.0));
        assert_eq!(summarize([(5, 1000)]).average, Some(5.0));
    }

    #[test]
    fn counts_each_star_and_the_total() {
        let summary = summarize([(5, 8), (4, 3), (3, 0), (1, 1)]);
        assert_eq!(summary.count, 12);
        assert_eq!(
            summary.stars,
            StarCounts {
                five: 8,
                four: 3,
                three: 0,
                two: 0,
                one: 1
            }
        );
    }

    #[test]
    fn the_same_rating_twice_adds_up() {
        assert_eq!(summarize([(4, 2), (4, 3)]).stars.four, 5);
    }

    #[test]
    fn serializes_stars_by_number() {
        let json = serde_json::to_value(summarize([(5, 2), (3, 1)])).unwrap();
        assert_eq!(json["average"], 4.3);
        assert_eq!(json["count"], 3);
        assert_eq!(json["stars"]["5"], 2);
        assert_eq!(json["stars"]["3"], 1);
        assert_eq!(json["stars"]["1"], 0);

        let empty = serde_json::to_value(summarize([])).unwrap();
        assert!(empty["average"].is_null());
    }

    #[test]
    fn average_in_tenths_handles_large_counts() {
        assert_eq!(average_in_tenths(4_999_999, 1_000_000), Some(50));
        assert_eq!(average_in_tenths(0, 0), None);
    }
}
