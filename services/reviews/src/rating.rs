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
